#!/usr/bin/env bash
# Eseguito DENTRO il container builder (vedi scripts/build-apk.sh). Non lanciarlo sull'host.
# Input:  /src (mobile/ in sola lettura), /bundle (pagine dell'app, solo canale next), /secrets (keystore +
#         password), env APP_URL, APP_VERSION, CHANNEL (stable|next|public), TEST_APP_ID (facoltativo: APK di prova)
# Output: /out/fitweek.apk + fitweek-apk.json  (next: fitweek-next.apk + fitweek-next-apk.json)
set -euo pipefail
: "${APP_URL?}" "${APP_VERSION:?}"   # APP_URL vuoto per l'app pubblica
CHANNEL="${CHANNEL:-stable}"
APP_ID="app.fitweek.personal"
APP_NAME="Adnixus"   # nome visibile (incarico 02); id, file e chiavi restano fitweek
STEM="fitweek"
if [[ "$CHANNEL" == next ]]; then
  APP_ID="app.fitweek.personal.next"   # id storico dell'app autonoma: cambiarlo impedirebbe di aggiornarla
  STEM="fitweek-next"
fi
KEYSTORE=/secrets/fitweek-release.jks KEY_ENV=/secrets/android-keystore.env KEY_ALIAS=fitweek
if [[ "$CHANNEL" == public ]]; then
  # App pubblica (P3.21, D-115): un'altra app accanto a quella dell'autore, senza server proposto, con la sua chiave;
  # si aggiorna dalle release di GitHub (static/js/update.js).
  APP_ID="app.adnixus"
  STEM="adnixus"
  KEYSTORE=/secrets/adnixus-public.jks KEY_ENV=/secrets/adnixus-keystore.env KEY_ALIAS=adnixus
fi
if [[ -n "${TEST_APP_ID:-}" ]]; then   # prova accanto all'app vera: altro id, altro nome, nessun aggiornamento
  APP_ID="$TEST_APP_ID"
  APP_NAME="Adnixus prova"
  STEM="fitweek-test"
fi
WEBVIEW_DEBUG=""   # solo nell'APK di prova: la WebView si guida dal computer via adb (prova nativa, incarico 01 §10)
[[ -n "${TEST_APP_ID:-}" ]] && WEBVIEW_DEBUG=', "webContentsDebuggingEnabled": true'

rm -rf /work/app && mkdir -p /work/app && cp -r /src/package.json /src/package-lock.json /src/www /work/app/
cd /work/app
npm ci --no-audit --no-fund --loglevel=error

if [[ "$CHANNEL" == next || "$CHANNEL" == public ]]; then
  # App autonoma: le pagine stanno nell'APK (origine http://localhost) e chiamano il server via rete.
  rm -rf www && cp -r /bundle www
  test -f www/index.html && test -f www/app-config.js
  SERVER_JSON='"server": { "androidScheme": "http", "cleartext": true },'
else
  # Guscio: carica la webapp dal server; la pagina offline ha il pulsante "Riprova" verso quel server.
  sed -i "s#window.FITWEEK_URL||'/'#'${APP_URL}'#" www/offline.html
  SERVER_JSON="\"server\": { \"url\": \"${APP_URL}\", \"cleartext\": true, \"errorPath\": \"offline.html\" },"
fi

cat > capacitor.config.json <<JSON
{
  "appId": "${APP_ID}",
  "appName": "${APP_NAME}",
  "webDir": "www",
  ${SERVER_JSON}
  "android": { "allowMixedContent": false${WEBVIEW_DEBUG} },
  "plugins": {
    "LocalNotifications": { "smallIcon": "ic_stat_fitweek", "iconColor": "#3f7d1f" },
    "CapacitorSQLite": { "androidIsEncryption": false, "androidBiometric": { "biometricAuth": false } }
  }
}
JSON

npx cap add android >/dev/null
MANIFEST=android/app/src/main/AndroidManifest.xml
# HTTP verso il server di casa (solo LAN/VPN) + permessi per notifiche e sveglie esatte.
sed -i 's#<application#<application android:usesCleartextTraffic="true"#' "$MANIFEST"
sed -i 's#</manifest>#    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />\n    <uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />\n    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />\n    <uses-permission android:name="android.permission.VIBRATE" />\n    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n</manifest>#' "$MANIFEST"
grep -q 'REQUEST_INSTALL_PACKAGES' "$MANIFEST" || { echo "Manifest non riconosciuto: permesso di installazione non inserito" >&2; exit 1; }
# Il plugin SQLite (D-096) dichiara biometria e impronta per i database cifrati, che FitWeek non usa: via dal manifest unito.
sed -i 's#<manifest xmlns:android="http://schemas.android.com/apk/res/android"#<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools"#' "$MANIFEST"
sed -i 's#</manifest>#    <uses-permission android:name="android.permission.USE_BIOMETRIC" tools:node="remove" />\n    <uses-permission android:name="android.permission.USE_FINGERPRINT" tools:node="remove" />\n</manifest>#' "$MANIFEST"
grep -q 'xmlns:tools' "$MANIFEST" && grep -q 'USE_BIOMETRIC" tools:node="remove"' "$MANIFEST" || { echo "Manifest non riconosciuto: permessi biometrici non tolti" >&2; exit 1; }
# L'aggiornamento dell'app (AppUpdatePlugin) consegna l'APK scaricato all'installatore di Android tramite il
# FileProvider già dichiarato da Capacitor: deve esporre la cartella cache dell'app.
grep -q 'fileprovider' "$MANIFEST" && grep -q '<cache-path' android/app/src/main/res/xml/file_paths.xml \
  || { echo "FileProvider di Capacitor non riconosciuto: l'aggiornamento dell'app non funzionerebbe" >&2; exit 1; }

# Plugin nativo SecureToken: custodisce il token di sessione nell'Android Keystore (AES-256-GCM)
# invece che in chiaro in localStorage.
PKG_DIR="android/app/src/main/java/${APP_ID//.//}"
cat > "$PKG_DIR/SecureTokenPlugin.java" <<JAVA
package ${APP_ID};

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "SecureToken")
public class SecureTokenPlugin extends Plugin {
    private static final String ALIAS = "fitweek_token_key";
    private static final String PREFS = "fitweek_secure";
    private static final String KEY_DATA = "token_gcm";
    private static final String KEY_IV = "token_iv";

    private static SecretKey secretKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!ks.containsAlias(ALIAS)) {
            KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            kg.init(new KeyGenParameterSpec.Builder(
                ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
            return kg.generateKey();
        }
        return ((KeyStore.SecretKeyEntry) ks.getEntry(ALIAS, null)).getSecretKey();
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** Il token per il lavoro in background (UpdateCheck, D-066), senza il JS; null se assente o illeggibile. */
    static String read(Context ctx) {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String enc = p.getString(KEY_DATA, null);
        String iv = p.getString(KEY_IV, null);
        if (enc == null || iv == null) return null;
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, secretKey(), new GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)));
            return new String(c.doFinal(Base64.decode(enc, Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception e) {
            NativeLog.add(ctx, "securetoken", "warn", "Token salvato non decifrabile (" + e.getClass().getSimpleName() + ")");
            return null;
        }
    }

    @PluginMethod
    public void get(PluginCall call) {
        String value = read(getContext());
        if (value == null) prefs().edit().clear().apply(); // illeggibile (es. chiave del Keystore persa): come assente
        JSObject ret = new JSObject();
        ret.put("value", value == null ? JSObject.NULL : value);
        call.resolve(ret);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String value = call.getString("value", "");
        if (value == null || value.isEmpty()) {
            prefs().edit().clear().apply();
            call.resolve();
            return;
        }
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, secretKey());
            byte[] cipher = c.doFinal(value.getBytes(StandardCharsets.UTF_8));
            prefs().edit()
                .putString(KEY_DATA, Base64.encodeToString(cipher, Base64.NO_WRAP))
                .putString(KEY_IV, Base64.encodeToString(c.getIV(), Base64.NO_WRAP))
                .apply();
            call.resolve();
        } catch (Exception e) {
            NativeLog.add(getContext(), "securetoken", "error", "Token non salvato nel Keystore (" + e.getClass().getSimpleName() + ")");
            call.reject("Keystore error", e);
        }
    }

    @PluginMethod
    public void clear(PluginCall call) {
        prefs().edit().clear().apply();
        call.resolve();
    }
}
JAVA

# Aggiornamento dell'app (1.11, D-033; in background dalla 1.25.8, D-066). UpdateCheck: regole comuni (scelta
# dell'APK, scaricamento con verifica SHA-256, APK pronto, notifica). UpdateWorker: il lavoro periodico di Android
# (ogni ora, solo su rete non a consumo, anche ad app chiusa) che scarica l'APK e avvisa. AppUpdatePlugin: i comandi
# per il JS. L'installazione la conferma sempre l'utente nella finestra di Android, che accetta solo un APK
# firmato con la stessa chiave dell'app installata.
cat > "$PKG_DIR/UpdateCheck.java" <<'JAVA'
package __APP_ID__;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.webkit.CookieManager;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.pm.PackageInfoCompat;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

final class UpdateCheck {
    private static final String PREFS = "fitweek_update";
    private static final String WORK = "fitweek-update";
    private static final String WORK_SOON = "fitweek-update-soon";
    private static final String CHANNEL = "fitweek-update";
    private static final int NOTIFICATION_ID = 7301;
    private static final long MAX_BYTES = 100L * 1024 * 1024;
    private static final int MAX_INFO_BYTES = 64 * 1024;

    private UpdateCheck() {}

    static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static File readyFile(Context ctx) {
        return new File(new File(ctx.getCacheDir(), "update"), "fitweek-ready.apk");
    }

    static long installedCode(Context ctx) throws Exception {
        return PackageInfoCompat.getLongVersionCode(ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0));
    }

    private static Constraints unmetered() {
        return new Constraints.Builder().setRequiredNetworkType(NetworkType.UNMETERED).build();
    }

    /** Indirizzi del server (dal JS) e lavoro periodico: ogni ora, solo su rete non a consumo, anche ad app chiusa. */
    static void schedule(Context ctx, String infoUrl, String downloadUrl) {
        prefs(ctx).edit().putString("info", infoUrl).putString("download", downloadUrl).apply();
        PeriodicWorkRequest every = new PeriodicWorkRequest.Builder(UpdateWorker.class, 1, TimeUnit.HOURS).setConstraints(unmetered()).build();
        WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.KEEP, every);
    }

    /** Lo stesso lavoro appena la rete lo consente: quando l'app aperta ha visto un aggiornamento. */
    static void runSoon(Context ctx) {
        OneTimeWorkRequest once = new OneTimeWorkRequest.Builder(UpdateWorker.class).setConstraints(unmetered()).build();
        WorkManager.getInstance(ctx).enqueueUniqueWork(WORK_SOON, ExistingWorkPolicy.KEEP, once);
    }

    /** versionCode dell'APK scaricato e ancora valido (più recente dell'app installata, impronta giusta), altrimenti 0. */
    static long readyCode(Context ctx) throws Exception {
        SharedPreferences p = prefs(ctx);
        long code = p.getLong("ready_code", 0);
        File f = readyFile(ctx);
        if (code > installedCode(ctx) && f.isFile() && sha256(f).equals(p.getString("ready_sha", ""))) return code;
        forget(ctx);
        return 0;
    }

    static void forget(Context ctx) {
        readyFile(ctx).delete();
        prefs(ctx).edit().remove("ready_code").remove("ready_version").remove("ready_sha").apply();
    }

    /** Passi del lavoro in background per il diario dell'app (D-067): nel registro nativo condiviso (D-117). */
    static void event(Context ctx, String level, String message) {
        NativeLog.add(ctx, "update", level, message);
    }

    /** Il lavoro in background. @return false se va ritentato (rete o server non raggiungibili) */
    static boolean run(Context ctx) {
        SharedPreferences p = prefs(ctx);
        String token = SecureTokenPlugin.read(ctx);
        String info = p.getString("info", null);
        String download = p.getString("download", null);
        if (token == null || info == null || download == null) { // nessun accesso: niente da chiedere
            event(ctx, "info", "Controllo saltato: nessun accesso o indirizzo del server");
            return true;
        }
        try {
            String auth = "Bearer " + token;
            JSONObject meta = pick(ctx, new JSONObject(getText(info, auth)));
            if (meta == null) {
                event(ctx, "info", "Controllo: nessuna versione nuova");
                return true;
            }
            long code = meta.getLong("version_code");
            if (readyCode(ctx) == code) return true; // già scaricato e già annunciato
            String sha = meta.getString("sha256");
            File target = readyFile(ctx);
            File tmp = new File(target.getParentFile(), "fitweek-download.apk");
            fetch(download, auth, tmp, sha);
            target.delete();
            if (!tmp.renameTo(target)) throw new IOException("APK non salvato");
            p.edit().putLong("ready_code", code).putString("ready_version", meta.optString("version")).putString("ready_sha", sha).apply();
            event(ctx, "info", "Scaricata e verificata " + meta.optString("version"));
            notifyReady(ctx, meta.optString("version"));
            return true;
        } catch (Exception e) {
            event(ctx, "warn", "Controllo o scaricamento non riuscito (si riprova): " + e);
            return false;
        }
    }

    /** Come pickUpdate in static/js/update.js: stesso app_id dell'app installata, versionCode più alto, impronta presente. */
    static JSONObject pick(Context ctx, JSONObject info) throws Exception {
        String id = ctx.getPackageName();
        JSONObject next = info.optJSONObject("next");
        JSONObject meta = null;
        if (next != null && id.equals(next.optString("app_id"))) meta = next;
        else if (info.optBoolean("available") && id.equals(info.optString("app_id", "app.fitweek.personal"))) meta = info;
        if (meta == null || !meta.optString("sha256").matches("[0-9a-f]{64}") || meta.optLong("version_code", 0) <= installedCode(ctx)) return null;
        return meta;
    }

    // Reindirizzamenti (l'APK pubblico sta nelle release di GitHub, che rimandano a un altro host): al massimo 5,
    // solo verso https, e credenziali (token o cookie) mai oltre l'indirizzo di partenza.
    private static HttpURLConnection open(String url, String authorization) throws IOException {
        URL target = new URL(url);
        boolean first = true;
        for (int hop = 0; hop < 5; hop++) {
            HttpURLConnection conn = (HttpURLConnection) target.openConnection();
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setInstanceFollowRedirects(false);
            if (first && authorization != null && !authorization.isEmpty()) {
                conn.setRequestProperty("Authorization", authorization);
            } else if (first) { // guscio stable: la sessione è il cookie della WebView
                String cookie = CookieManager.getInstance().getCookie(url);
                if (cookie != null) conn.setRequestProperty("Cookie", cookie);
            }
            int status = conn.getResponseCode();
            if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null) throw new IOException("HTTP " + status + " senza destinazione");
                target = new URL(target, location);
                if (!"https".equals(target.getProtocol())) throw new IOException("reindirizzamento non https");
                first = false;
                continue;
            }
            if (status != 200) {
                conn.disconnect();
                throw new IOException("HTTP " + status);
            }
            return conn;
        }
        throw new IOException("troppi reindirizzamenti");
    }

    private static String getText(String url, String authorization) throws IOException {
        HttpURLConnection conn = open(url, authorization);
        try (InputStream in = conn.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) {
                if (out.size() + n > MAX_INFO_BYTES) throw new IOException("risposta troppo grande");
                out.write(buf, 0, n);
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            conn.disconnect();
        }
    }

    /** Scarica in `file` e controlla l'impronta: se non corrisponde il file viene eliminato e l'errore lo dice. */
    static void fetch(String url, String authorization, File file, String expected) throws Exception {
        File dir = file.getParentFile();
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("cartella temporanea non disponibile");
        HttpURLConnection conn = open(url, authorization);
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        long total = 0;
        try (InputStream in = conn.getInputStream(); OutputStream out = new FileOutputStream(file)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (total > MAX_BYTES) throw new IOException("file troppo grande");
                digest.update(buf, 0, n);
                out.write(buf, 0, n);
            }
        } catch (Exception e) {
            file.delete();
            throw e;
        } finally {
            conn.disconnect();
        }
        if (!hex(digest.digest()).equals(expected)) {
            file.delete();
            throw new IOException("Il file scaricato non corrisponde all'impronta attesa: aggiornamento annullato");
        }
    }

    static String sha256(File f) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) digest.update(buf, 0, n);
        }
        return hex(digest.digest());
    }

    private static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder();
        for (byte b : bytes) out.append(String.format("%02x", b));
        return out.toString();
    }

    /** Notifica "pronta": toccandola si apre l'app, che propone l'installazione. Senza permesso, solo la finestra. */
    private static void notifyReady(Context ctx, String version) {
        NotificationManagerCompat nm = NotificationManagerCompat.from(ctx);
        if (!nm.areNotificationsEnabled()) {
            event(ctx, "info", "Notifica non mostrata: notifiche dell'app disattivate");
            return;
        }
        ctx.getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, "Aggiornamenti dell'app", NotificationManager.IMPORTANCE_DEFAULT));
        Intent open = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        PendingIntent tap = PendingIntent.getActivity(ctx, NOTIFICATION_ID, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_fitweek)
            .setContentTitle("FitWeek " + version + " è pronta")
            .setContentText("Scaricata e verificata: apri l'app per installarla")
            .setContentIntent(tap)
            .setAutoCancel(true);
        try {
            nm.notify(NOTIFICATION_ID, b.build());
        } catch (SecurityException e) {
            /* permesso tolto nel frattempo: resta la finestra all'apertura */
        }
    }
}
JAVA
sed -i "s/__APP_ID__/${APP_ID}/" "$PKG_DIR/UpdateCheck.java"

cat > "$PKG_DIR/UpdateWorker.java" <<'JAVA'
package __APP_ID__;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

public class UpdateWorker extends Worker {
    public UpdateWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        return UpdateCheck.run(getApplicationContext()) ? Result.success() : Result.retry();
    }
}
JAVA
sed -i "s/__APP_ID__/${APP_ID}/" "$PKG_DIR/UpdateWorker.java"

cat > "$PKG_DIR/AppUpdatePlugin.java" <<'JAVA'
package __APP_ID__;

import android.content.Intent;
import android.net.Uri;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;

@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {
    private static boolean validUrl(String url) {
        return url != null && (url.startsWith("http://") || url.startsWith("https://"));
    }

    /** Scarica subito l'APK (pulsante "Aggiorna", qualsiasi rete) e apre l'installatore. */
    @PluginMethod
    public void install(final PluginCall call) {
        final String url = call.getString("url", "");
        final String expected = call.getString("sha256", "");
        final String authorization = call.getString("authorization", "");
        if (!validUrl(url) || expected == null || !expected.matches("[0-9a-f]{64}")) {
            call.reject("Parametri non validi");
            return;
        }
        new Thread(() -> {
            File apk = new File(new File(getContext().getCacheDir(), "update"), "fitweek-update.apk");
            try {
                UpdateCheck.fetch(url, authorization, apk, expected);
                openInstaller(apk);
                JSObject ret = new JSObject();
                ret.put("started", true);
                call.resolve(ret);
            } catch (Exception e) {
                NativeLog.add(getContext(), "update", "error", "Download o installazione non riusciti", e);
                call.reject("Download o installazione non riusciti: " + e.getMessage(), e);
            }
        }).start();
    }

    /** Lavoro in background (D-066): indirizzi da usare ad app chiusa, ricontrollo ogni ora su rete non a consumo. */
    @PluginMethod
    public void schedule(PluginCall call) {
        String info = call.getString("infoUrl", "");
        String download = call.getString("downloadUrl", "");
        if (!validUrl(info) || !validUrl(download)) {
            call.reject("Parametri non validi");
            return;
        }
        UpdateCheck.schedule(getContext(), info, download);
        call.resolve();
    }

    @PluginMethod
    public void downloadSoon(PluginCall call) {
        UpdateCheck.runSoon(getContext());
        call.resolve();
    }

    /** L'APK già scaricato e verificato in background, se c'è: { version, version_code }, altrimenti {}. */
    @PluginMethod
    public void ready(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            long code = UpdateCheck.readyCode(getContext());
            if (code > 0) {
                ret.put("version_code", code);
                ret.put("version", UpdateCheck.prefs(getContext()).getString("ready_version", ""));
            }
        } catch (Exception e) {
            /* app installata non leggibile: nessun aggiornamento pronto */
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void installReady(PluginCall call) {
        try {
            if (UpdateCheck.readyCode(getContext()) == 0) {
                call.reject("Nessun aggiornamento pronto");
                return;
            }
            openInstaller(UpdateCheck.readyFile(getContext()));
            call.resolve();
        } catch (Exception e) {
            call.reject("Installazione non riuscita: " + e.getMessage(), e);
        }
    }

    private void openInstaller(File apk) {
        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
    }
}
JAVA
sed -i "s/__APP_ID__/${APP_ID}/" "$PKG_DIR/AppUpdatePlugin.java"
# UpdateWorker estende Worker, che in Java richiede ListenableFuture in compilazione. Health Connect porta già
# Guava 31.1-android nell'APK (e con lei il listenablefuture "vuoto"): la si dichiara, nessun peso in più.
sed -i "s#^dependencies {#dependencies {\n    implementation 'androidx.work:work-runtime:2.9.1'\n    implementation 'com.google.guava:guava:31.1-android'#" android/app/build.gradle
grep -q 'work-runtime' android/app/build.gradle || { echo "build.gradle non riconosciuto: WorkManager non aggiunto" >&2; exit 1; }

# Plugin nativo HealthConnect (D-040, 1.15): legge da Health Connect sonno, passi, battito a riposo, battito, HRV,
# SpO2 e peso, solo
# con l'app aperta e solo i tipi consentiti dall'utente. Non scrive nulla su Health Connect. Il JS riassume e
# invia al server (static/js/watch.js). Libreria 1.1.0 stabile (dalla 1.37.0, con Capacitor 9; prima 1.1.0-alpha08).
# È in Kotlin perché la libreria espone solo funzioni sospese: AGP 9 compila il Kotlin da sé.
cat > "$PKG_DIR/HealthConnectPlugin.kt" <<'KOTLIN'
package __APP_ID__

import android.content.Intent
import androidx.activity.result.ActivityResult
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.HeartRateVariabilityRmssdRecord
import androidx.health.connect.client.records.OxygenSaturationRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.time.Instant
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.Period
import java.time.ZoneId
import kotlin.reflect.KClass
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

@CapacitorPlugin(name = "HealthConnect")
class HealthConnectPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    // Nome usato dal JS → permesso di lettura di Health Connect
    private val kinds: Map<String, String> = mapOf(
        "sleep" to HealthPermission.getReadPermission(SleepSessionRecord::class),
        "steps" to HealthPermission.getReadPermission(StepsRecord::class),
        "heart_rate" to HealthPermission.getReadPermission(HeartRateRecord::class),
        "resting_heart_rate" to HealthPermission.getReadPermission(RestingHeartRateRecord::class),
        "hrv" to HealthPermission.getReadPermission(HeartRateVariabilityRmssdRecord::class),
        "spo2" to HealthPermission.getReadPermission(OxygenSaturationRecord::class),
        "weight" to HealthPermission.getReadPermission(WeightRecord::class),
    )

    private fun client() = HealthConnectClient.getOrCreate(context)
    private fun namesOf(granted: Set<String>) = JSArray(kinds.filterValues { it in granted }.keys.toList())
    private fun instant(call: PluginCall, key: String): Instant =
        OffsetDateTime.parse(call.getString(key) ?: throw IllegalArgumentException("manca $key")).toInstant()

    /** Esegue `block` e risponde; ogni errore diventa un rifiuto leggibile, mai un crash dell'app. */
    private fun run(call: PluginCall, block: suspend () -> JSObject) {
        scope.launch {
            try {
                call.resolve(block())
            } catch (e: Exception) {
                NativeLog.add(context, "healthconnect", "warn", "${call.methodName} non riuscita: $e")
                call.reject(e.message ?: "Health Connect non risponde")
            }
        }
    }

    @PluginMethod
    fun availability(call: PluginCall) {
        val status = when (HealthConnectClient.getSdkStatus(context)) {
            HealthConnectClient.SDK_AVAILABLE -> "available"
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "update_required"
            else -> "unavailable"
        }
        call.resolve(JSObject().put("status", status))
    }

    @PluginMethod
    fun grantedPermissions(call: PluginCall) = run(call) {
        JSObject().put("granted", namesOf(client().permissionController.getGrantedPermissions()))
    }

    @PluginMethod
    fun requestAccess(call: PluginCall) {
        val intent = PermissionController.createRequestPermissionResultContract().createIntent(context, kinds.values.toSet())
        startActivityForResult(call, intent, "permissionsResult")
    }

    @ActivityCallback
    fun permissionsResult(call: PluginCall, result: ActivityResult) {
        NativeLog.add(context, "healthconnect", "info", "Finestra dei permessi chiusa")
        // La finestra di Android può essere chiusa senza scegliere: conta ciò che risulta concesso adesso.
        grantedPermissions(call)
    }

    @PluginMethod
    fun openSettings(call: PluginCall) {
        val intent = Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
        call.resolve()
    }

    private suspend fun <T : Record> readAll(type: KClass<T>, from: Instant, to: Instant): List<T> {
        val out = mutableListOf<T>()
        var page: String? = null
        do {
            val response = client().readRecords(ReadRecordsRequest(type, TimeRangeFilter.between(from, to), pageToken = page))
            out += response.records
            page = response.pageToken
        } while (!page.isNullOrEmpty())
        return out
    }

    private fun stageName(type: Int) = when (type) {
        SleepSessionRecord.STAGE_TYPE_DEEP -> "deep"
        SleepSessionRecord.STAGE_TYPE_LIGHT -> "light"
        SleepSessionRecord.STAGE_TYPE_REM -> "rem"
        SleepSessionRecord.STAGE_TYPE_AWAKE, SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED -> "awake"
        else -> "other"
    }

    @PluginMethod
    fun readSleep(call: PluginCall) = run(call) {
        val sessions = JSArray()
        for (s in readAll(SleepSessionRecord::class, instant(call, "from"), instant(call, "to"))) {
            val stages = JSArray()
            for (st in s.stages) {
                stages.put(JSObject().put("start", st.startTime.toString()).put("end", st.endTime.toString()).put("stage", stageName(st.stage)))
            }
            sessions.put(JSObject().put("start", s.startTime.toString()).put("end", s.endTime.toString()).put("stages", stages))
        }
        JSObject().put("sessions", sessions)
    }

    /** Passi per giorno locale, sommati da Health Connect senza contare due volte le stesse fonti. */
    @PluginMethod
    fun readSteps(call: PluginCall) = run(call) {
        val zone = ZoneId.systemDefault()
        val from = LocalDateTime.ofInstant(instant(call, "from"), zone).toLocalDate().atStartOfDay()
        val to = LocalDateTime.ofInstant(instant(call, "to"), zone)
        val groups = client().aggregateGroupByPeriod(
            AggregateGroupByPeriodRequest(setOf(StepsRecord.COUNT_TOTAL), TimeRangeFilter.between(from, to), Period.ofDays(1)),
        )
        val days = JSArray()
        for (g in groups) {
            val steps = g.result[StepsRecord.COUNT_TOTAL] ?: continue
            days.put(JSObject().put("date", g.startTime.toLocalDate().toString()).put("steps", steps))
        }
        JSObject().put("days", days)
    }

    @PluginMethod
    fun readRestingHeartRate(call: PluginCall) = run(call) {
        val records = JSArray()
        for (r in readAll(RestingHeartRateRecord::class, instant(call, "from"), instant(call, "to"))) {
            records.put(JSObject().put("time", r.time.toString()).put("bpm", r.beatsPerMinute))
        }
        JSObject().put("records", records)
    }

    @PluginMethod
    fun readHeartRate(call: PluginCall) = run(call) {
        val samples = JSArray()
        for (r in readAll(HeartRateRecord::class, instant(call, "from"), instant(call, "to"))) {
            for (s in r.samples) samples.put(JSObject().put("time", s.time.toString()).put("bpm", s.beatsPerMinute))
        }
        JSObject().put("samples", samples)
    }

    /** Variabilità del battito (RMSSD, ms): una misura per record, la media del giorno la fa il JS. */
    @PluginMethod
    fun readHrv(call: PluginCall) = run(call) {
        val records = JSArray()
        for (r in readAll(HeartRateVariabilityRmssdRecord::class, instant(call, "from"), instant(call, "to"))) {
            records.put(JSObject().put("time", r.time.toString()).put("value", r.heartRateVariabilityMillis))
        }
        JSObject().put("records", records)
    }

    @PluginMethod
    fun readSpo2(call: PluginCall) = run(call) {
        val records = JSArray()
        for (r in readAll(OxygenSaturationRecord::class, instant(call, "from"), instant(call, "to"))) {
            records.put(JSObject().put("time", r.time.toString()).put("value", r.percentage.value))
        }
        JSObject().put("records", records)
    }

    @PluginMethod
    fun readWeight(call: PluginCall) = run(call) {
        val records = JSArray()
        for (r in readAll(WeightRecord::class, instant(call, "from"), instant(call, "to"))) {
            records.put(JSObject().put("time", r.time.toString()).put("kg", r.weight.inKilograms))
        }
        JSObject().put("records", records)
    }

    override fun handleOnDestroy() {
        scope.cancel()
    }
}
KOTLIN
sed -i "s/__APP_ID__/${APP_ID}/" "$PKG_DIR/HealthConnectPlugin.kt"

# Plugin nativo WatchLink (1.19, D-044): parla con l'app FitWeek sull'orologio Wear OS (mobile/wear) tramite il
# Data Layer. I messaggi in arrivo si accumulano qui anche se la pagina è in pausa (telefono in tasca) e il JS li
# ritira con drain(): nessun battito perso finché l'app è viva. Percorsi e formati: mobile/wear/.../Link.kt.
cat > "$PKG_DIR/WatchLinkPlugin.kt" <<'KOTLIN'
package __APP_ID__

import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.android.gms.wearable.MessageClient
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.Wearable

@CapacitorPlugin(name = "WatchLink")
class WatchLinkPlugin : Plugin(), MessageClient.OnMessageReceivedListener {
    private val inbox = ArrayDeque<JSObject>()
    private var overflowed = false

    override fun load() {
        Wearable.getMessageClient(context).addListener(this)
    }

    override fun handleOnDestroy() {
        Wearable.getMessageClient(context).removeListener(this)
    }

    override fun onMessageReceived(event: MessageEvent) {
        val message = JSObject().put("path", event.path).put("data", String(event.data, Charsets.UTF_8))
            .put("at", System.currentTimeMillis())
        if (event.path != "/fitweek/hr") NativeLog.add(context, "watchlink", "info", "Dall'orologio: ${event.path}") // il battito arriva ogni 2 s
        synchronized(inbox) {
            inbox.addLast(message)
            if (inbox.size > MAX_INBOX && !overflowed) {
                overflowed = true
                NativeLog.add(context, "watchlink", "warn", "Troppi messaggi dall'orologio non letti: si perdono i più vecchi")
            }
            while (inbox.size > MAX_INBOX) inbox.removeFirst() // in ore di tasca: si perdono i più vecchi
        }
        notifyListeners("message", JSObject())
    }

    /** Messaggi arrivati dall'ultima volta, in ordine. */
    @PluginMethod
    fun drain(call: PluginCall) {
        val out = JSArray()
        synchronized(inbox) {
            inbox.forEach { out.put(it) }
            inbox.clear()
        }
        call.resolve(JSObject().put("messages", out))
    }

    /** Manda a tutti gli orologi collegati; risponde con quanti erano raggiungibili. */
    @PluginMethod
    fun send(call: PluginCall) {
        val path = call.getString("path") ?: return call.reject("manca path")
        val data = (call.getString("data") ?: "").toByteArray(Charsets.UTF_8)
        Wearable.getNodeClient(context).connectedNodes
            .addOnSuccessListener { nodes ->
                for (node in nodes) Wearable.getMessageClient(context).sendMessage(node.id, path, data)
                call.resolve(JSObject().put("nodes", nodes.size))
            }
            .addOnFailureListener { e -> // niente Play Services Wear: nessun orologio
                NativeLog.add(context, "watchlink", "info", "Nessun orologio raggiungibile: $e")
                call.resolve(JSObject().put("nodes", 0))
            }
    }

    companion object {
        private const val MAX_INBOX = 20_000
    }
}
KOTLIN
sed -i "s/__APP_ID__/${APP_ID}/" "$PKG_DIR/WatchLinkPlugin.kt"
sed -i "s#^dependencies {#dependencies {\n    implementation 'com.google.android.gms:play-services-wearable:18.1.0'#" android/app/build.gradle
grep -q 'play-services-wearable' android/app/build.gradle || { echo "build.gradle non riconosciuto: Data Layer non aggiunto" >&2; exit 1; }

# Gradle (Capacitor 9, AGP 9, P3.22): Kotlin è già dentro AGP (niente plugin a parte), libreria Health Connect
# stabile, minSdk 26 (quello di Capacitor 9). targetSdk 36 e non 37: l'Android 17 chiede un permesso in più per
# parlare con un server in rete locale (ACCESS_LOCAL_NETWORK), da gestire prima di salire; il Play Store chiede 36
# fino ad agosto 2027. Release senza R8 (AGP 9 lo accende): i plugin e il WorkManager si caricano per nome.
sed -i "s#^dependencies {#dependencies {\n    implementation 'androidx.health.connect:connect-client:1.1.0'\n    implementation 'org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2'#" android/app/build.gradle
grep -q 'connect-client' android/app/build.gradle || { echo "build.gradle dell'app non riconosciuto: Health Connect non aggiunto" >&2; exit 1; }
sed -i 's/minSdkVersion = [0-9]*/minSdkVersion = 26/' android/variables.gradle
grep -q 'minSdkVersion = 26' android/variables.gradle || { echo "variables.gradle non riconosciuto: minSdk non portato a 26" >&2; exit 1; }
sed -i 's/targetSdkVersion = [0-9]*/targetSdkVersion = 36/' android/variables.gradle
sed -i "0,/defaultConfig {/s#defaultConfig {#defaultConfig {\n        targetSdk 36#" android/app/build.gradle
sed -i 's/minifyEnabled true/minifyEnabled false/' android/app/build.gradle
grep -q 'targetSdk 36' android/app/build.gradle || { echo "build.gradle dell'app non riconosciuto: targetSdk non fissato" >&2; exit 1; }
# Archivio SQLite (D-096, D-097): il plugin porta SQLCipher per 4 ABI (~14,6 MB); i telefoni Android sono ARM.
sed -i "0,/defaultConfig {/s#defaultConfig {#defaultConfig {\n        ndk { abiFilters 'arm64-v8a', 'armeabi-v7a' }#" android/app/build.gradle
grep -q "abiFilters 'arm64-v8a'" android/app/build.gradle || { echo "build.gradle dell'app non riconosciuto: abiFilters non aggiunto" >&2; exit 1; }

# Manifest: permessi di sola lettura, visibilità dell'app Health Connect (Android 13 e precedenti) e la schermata
# che spiega l'uso dei dati, senza la quale Android non mostra la richiesta dei permessi: apre l'app stessa.
sed -i 's#</manifest>#    <uses-permission android:name="android.permission.health.READ_SLEEP" />\n    <uses-permission android:name="android.permission.health.READ_STEPS" />\n    <uses-permission android:name="android.permission.health.READ_HEART_RATE" />\n    <uses-permission android:name="android.permission.health.READ_RESTING_HEART_RATE" />\n    <uses-permission android:name="android.permission.health.READ_HEART_RATE_VARIABILITY" />\n    <uses-permission android:name="android.permission.health.READ_OXYGEN_SATURATION" />\n    <uses-permission android:name="android.permission.health.READ_WEIGHT" />\n    <queries><package android:name="com.google.android.apps.healthdata" /></queries>\n</manifest>#' "$MANIFEST"
sed -i 's#</application>#    <activity-alias android:name="ViewPermissionUsageActivity" android:exported="true" android:targetActivity=".MainActivity" android:permission="android.permission.START_VIEW_PERMISSION_USAGE">\n            <intent-filter>\n                <action android:name="android.intent.action.VIEW_PERMISSION_USAGE" />\n                <category android:name="android.intent.category.HEALTH_PERMISSIONS" />\n            </intent-filter>\n        </activity-alias>\n    </application>#' "$MANIFEST"
sed -i '0,/<intent-filter>/s#<intent-filter>#<intent-filter>\n                <action android:name="androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE" />\n            </intent-filter>\n            <intent-filter>#' "$MANIFEST"
grep -q 'READ_SLEEP' "$MANIFEST" && grep -q 'HEALTH_PERMISSIONS' "$MANIFEST" && grep -q 'ACTION_SHOW_PERMISSIONS_RATIONALE' "$MANIFEST" \
  || { echo "Manifest non riconosciuto: permessi di Health Connect non inseriti" >&2; exit 1; }

# Scorciatoie tenendo premuta l'icona (1.21, tappa 8): aprono fitweek://open/<azione>, che l'app riceve dal plugin
# App (appUrlOpen / getLaunchUrl) e gestisce in static/js/native.js. Nessun permesso in più.
mkdir -p android/app/src/main/res/xml
cat > android/app/src/main/res/xml/shortcuts.xml <<XML
<?xml version="1.0" encoding="utf-8"?>
<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">
  <shortcut android:shortcutId="training" android:enabled="true" android:icon="@mipmap/ic_launcher" android:shortcutShortLabel="@string/sc_training">
    <intent android:action="android.intent.action.VIEW" android:targetPackage="${APP_ID}" android:targetClass="${APP_ID}.MainActivity" android:data="fitweek://open/training" />
  </shortcut>
  <shortcut android:shortcutId="weight" android:enabled="true" android:icon="@mipmap/ic_launcher" android:shortcutShortLabel="@string/sc_weight">
    <intent android:action="android.intent.action.VIEW" android:targetPackage="${APP_ID}" android:targetClass="${APP_ID}.MainActivity" android:data="fitweek://open/weight" />
  </shortcut>
</shortcuts>
XML
STRINGS=android/app/src/main/res/values/strings.xml
sed -i 's#</resources>#    <string name="sc_training">Allenamento</string>\n    <string name="sc_weight">Pesata</string>\n</resources>#' "$STRINGS"
sed -i '0,/<\/activity>/s#</activity>#    <intent-filter>\n                <action android:name="android.intent.action.VIEW" />\n                <category android:name="android.intent.category.DEFAULT" />\n                <data android:scheme="fitweek" android:host="open" />\n            </intent-filter>\n            <meta-data android:name="android.app.shortcuts" android:resource="@xml/shortcuts" />\n        </activity>#' "$MANIFEST"
grep -q 'sc_training' "$STRINGS" && grep -q 'android.app.shortcuts' "$MANIFEST" || { echo "Manifest o strings non riconosciuti: scorciatoie non aggiunte" >&2; exit 1; }

# Salvataggio di un file scelto dall'utente (backup senza server, D-100): la finestra "Salva" di Android (Storage
# Access Framework), nessun permesso di archivio. L'utente sceglie cartella e nome; l'app scrive solo lì.
# autoSave (P0.4): copia settimanale del backup in Download/Adnixus con MediaStore (Android 10+, nessun permesso);
# tiene le ultime `keep` copie, e può vedere ed eliminare solo i file che ha scritto lei.
cat > "$PKG_DIR/FileSavePlugin.java" <<'JAVA'
package __APP_ID__;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "FileSave")
public class FileSavePlugin extends Plugin {
    @PluginMethod
    public void save(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("mime", "application/json"))
            .putExtra(Intent.EXTRA_TITLE, call.getString("name", "fitweek.json"));
        startActivityForResult(call, intent, "saved");
    }

    @PluginMethod
    public void autoSave(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            call.resolve(new JSObject().put("saved", false).put("reason", "Serve Android 10 o successivo"));
            return;
        }
        String folder = Environment.DIRECTORY_DOWNLOADS + "/Adnixus/";
        ContentResolver resolver = getContext().getContentResolver();
        Uri downloads = MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, call.getString("name", "adnixus-backup.json"));
        values.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, folder);
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = null;
        try {
            uri = resolver.insert(downloads, values);
            if (uri == null) throw new IllegalStateException("cartella Download non disponibile");
            try (OutputStream out = resolver.openOutputStream(uri, "w")) {
                out.write(call.getString("text", "").getBytes(StandardCharsets.UTF_8));
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(uri, done, null, null);
        } catch (Exception e) {
            if (uri != null) resolver.delete(uri, null, null); // niente copie a metà
            NativeLog.add(getContext(), "filesave", "warn", "Copia automatica non scritta", e);
            call.resolve(new JSObject().put("saved", false).put("reason", String.valueOf(e.getMessage())));
            return;
        }
        prune(resolver, downloads, folder, call.getInt("keep", 4), uri);
        call.resolve(new JSObject().put("saved", true));
    }

    // Toglie le copie più vecchie scritte dall'app oltre le ultime `keep`; la copia appena scritta resta sempre.
    private void prune(ContentResolver resolver, Uri downloads, String folder, int keep, Uri written) {
        String[] cols = { MediaStore.MediaColumns._ID };
        String where = MediaStore.MediaColumns.RELATIVE_PATH + "=? AND " + MediaStore.MediaColumns.DISPLAY_NAME + " LIKE 'adnixus-backup-%'";
        try (Cursor c = resolver.query(downloads, cols, where, new String[] { folder }, MediaStore.MediaColumns.DATE_ADDED + " DESC")) {
            int seen = 0;
            while (c != null && c.moveToNext()) {
                Uri item = ContentUris.withAppendedId(downloads, c.getLong(0));
                if (item.equals(written) || ++seen <= keep - 1) continue;
                resolver.delete(item, null, null);
            }
        } catch (Exception ignored) {
            // la copia nuova c'è già: una pulizia mancata lascia solo qualche file in più
        }
    }

    @ActivityCallback
    private void saved(PluginCall call, ActivityResult result) {
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (uri == null) {
            call.resolve(new JSObject().put("saved", false)); // finestra chiusa senza scegliere
            return;
        }
        try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) {
            out.write(call.getString("text", "").getBytes(StandardCharsets.UTF_8));
            call.resolve(new JSObject().put("saved", true));
        } catch (Exception e) {
            NativeLog.add(getContext(), "filesave", "error", "Scrittura del file non riuscita", e);
            call.reject("Scrittura del file non riuscita: " + e.getMessage());
        }
    }
}
JAVA
sed -i "s/__APP_ID__/${APP_ID}/" "$PKG_DIR/FileSavePlugin.java"

# Diario nativo (1.40.0, D-117): NativeLog è il registro condiviso in cui ogni plugin (e il lavoro in background, anche
# ad app chiusa) scrive i propri eventi ed errori, tenuto nelle preferenze dell'app (al massimo 300 voci) per non
# perderlo se Android chiude il processo; con il gestore delle eccezioni non catturate scrive anche un crash prima che
# l'app si chiuda. NativeLogPlugin.drain() consegna al JS (static/js/nativelog.js) quelle voci e le righe nuove del
# logcat del SOLO processo dell'app (avvisi ed errori: nessun permesso), raggruppate e limitate. Mai token né
# password: i plugin scrivono solo il tipo e il messaggio dell'errore.
cat > "$PKG_DIR/NativeLog.java" <<'JAVA'
package __APP_ID__;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;
import java.time.Instant;
import org.json.JSONArray;
import org.json.JSONObject;

final class NativeLog {
    private static final String PREFS = "fitweek_nativelog";
    private static final int MAX = 300;
    static final String TAG = "Adnixus"; // nel logcat per adb; escluso dalla lettura del logcat (è già qui)

    private NativeLog() {}

    static void add(Context ctx, String plugin, String level, String message) {
        write(ctx, plugin, level, message, "", false);
    }

    static void add(Context ctx, String plugin, String level, String message, Throwable error) {
        write(ctx, plugin, level, message + ": " + error, Log.getStackTraceString(error), false);
    }

    private static synchronized void write(Context ctx, String plugin, String level, String message, String detail, boolean now) {
        Log.println("error".equals(level) ? Log.ERROR : "warn".equals(level) ? Log.WARN : Log.INFO, TAG, plugin + ": " + message);
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        try {
            JSONArray all = new JSONArray(p.getString("items", "[]"));
            all.put(new JSONObject().put("at", Instant.now().toString()).put("plugin", plugin).put("level", level)
                .put("message", cut(message, 500)).put("detail", cut(detail, 4000)));
            JSONArray kept = new JSONArray();
            for (int i = Math.max(0, all.length() - MAX); i < all.length(); i++) kept.put(all.get(i));
            SharedPreferences.Editor e = p.edit().putString("items", kept.toString());
            if (now) e.commit(); else e.apply();
        } catch (Exception e) {
            p.edit().remove("items").apply(); // registro rovinato: si riparte vuoti
        }
    }

    static synchronized JSONArray drain(Context ctx) {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String out = p.getString("items", "[]");
        p.edit().remove("items").apply();
        try {
            return new JSONArray(out);
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    /** Un'eccezione non catturata chiude l'app: prima la si scrive (subito, non in differita), poi decide Android. */
    static void catchCrashes(Context ctx) {
        Context app = ctx.getApplicationContext();
        Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
            write(app, "crash", "error", "Chiusura per errore nel thread " + thread.getName() + ": " + error, Log.getStackTraceString(error), true);
            if (previous != null) previous.uncaughtException(thread, error);
        });
    }

    static String cut(String text, int n) {
        String s = String.valueOf(text);
        return s.length() > n ? s.substring(0, n) : s;
    }
}
JAVA
sed -i "s/__APP_ID__/${APP_ID}/" "$PKG_DIR/NativeLog.java"

cat > "$PKG_DIR/NativeLogPlugin.java" <<'JAVA'
package __APP_ID__;

import android.os.Process;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "NativeLog")
public class NativeLogPlugin extends Plugin {
    private static final int MAX_LINES = 200; // righe del logcat per lettura: le altre si contano soltanto
    // "-v epoch": "1703330000.123  4321  4321 W chromium: messaggio"
    private static final Pattern LINE = Pattern.compile("^\\s*(\\d+)\\.(\\d{3})\\d*\\s+\\d+\\s+\\d+\\s+([VDIWEF])\\s+(.*?)\\s*: (.*)$");
    private String since = null; // orario dell'ultima riga letta, nel formato di logcat -T

    @Override
    public void load() {
        NativeLog.add(getContext(), "app", "info", "Avvio nativo (Android " + android.os.Build.VERSION.SDK_INT + ", " + android.os.Build.MODEL + ")");
    }

    /** Voci del registro nativo e righe nuove del logcat dall'ultima lettura: { items: [{ at, plugin, level, message, detail, count }] }. */
    @PluginMethod
    public void drain(PluginCall call) {
        JSONArray items = NativeLog.drain(getContext());
        try {
            for (JSONObject line : logcat()) items.put(line);
        } catch (Exception e) {
            items.put(entry(Instant.now().toString(), "logcat", "warn", "Logcat non leggibile: " + e, 1));
        }
        JSObject ret = new JSObject();
        try {
            ret.put("items", new JSArray(items.toString()));
        } catch (Exception e) {
            ret.put("items", new JSArray());
        }
        call.resolve(ret);
    }

    /** Righe del logcat di questo processo: avvisi ed errori, più Capacitor da "info". Uguali raggruppate con il conteggio. */
    private synchronized List<JSONObject> logcat() throws Exception {
        List<String> cmd = new ArrayList<>(Arrays.asList("logcat", "-d", "-v", "epoch", "--pid=" + Process.myPid()));
        if (since == null) cmd.addAll(Arrays.asList("-t", String.valueOf(MAX_LINES)));
        else cmd.addAll(Arrays.asList("-T", since));
        cmd.addAll(Arrays.asList("*:W", "Capacitor:I", "Capacitor/Plugin:I", "Capacitor/Console:S", NativeLog.TAG + ":S"));
        java.lang.Process proc = new ProcessBuilder(cmd).redirectErrorStream(true).start();
        Map<String, JSONObject> grouped = new LinkedHashMap<>();
        int taken = 0, skipped = 0;
        String previous = since;
        try (BufferedReader in = new BufferedReader(new InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8))) {
            String raw;
            while ((raw = in.readLine()) != null) {
                Matcher m = LINE.matcher(raw);
                if (!m.matches()) continue; // intestazioni "--------- beginning of …"
                String at = m.group(1) + "." + m.group(2);
                if (previous != null && Double.parseDouble(at) <= Double.parseDouble(previous)) continue; // -T comprende l'ultima già letta
                since = at;
                if (taken >= MAX_LINES) { skipped++; continue; }
                String level = "EF".contains(m.group(3)) ? "error" : "W".equals(m.group(3)) ? "warn" : "info";
                String message = NativeLog.cut(m.group(4) + ": " + m.group(5), 500);
                JSONObject same = grouped.get(level + message);
                if (same != null) { same.put("count", same.getInt("count") + 1); continue; }
                String iso = Instant.ofEpochMilli(Long.parseLong(m.group(1)) * 1000 + Long.parseLong(m.group(2))).toString();
                grouped.put(level + message, entry(iso, "logcat", level, message, 1));
                taken++;
            }
        } finally {
            proc.destroy();
        }
        if (since == null) since = String.format(java.util.Locale.ROOT, "%.3f", System.currentTimeMillis() / 1000.0);
        List<JSONObject> out = new ArrayList<>(grouped.values());
        if (skipped > 0) out.add(entry(Instant.now().toString(), "logcat", "warn", skipped + " righe del logcat non lette (troppe in un minuto)", 1));
        return out;
    }

    private static JSONObject entry(String at, String plugin, String level, String message, int count) {
        try {
            return new JSONObject().put("at", at).put("plugin", plugin).put("level", level).put("message", message).put("count", count);
        } catch (Exception e) {
            return new JSONObject();
        }
    }
}
JAVA
sed -i "s/__APP_ID__/${APP_ID}/" "$PKG_DIR/NativeLogPlugin.java"

cat > "$PKG_DIR/MainActivity.java" <<JAVA
package ${APP_ID};

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SecureTokenPlugin.class);
        registerPlugin(AppUpdatePlugin.class);
        registerPlugin(HealthConnectPlugin.class);
        registerPlugin(WatchLinkPlugin.class);
        registerPlugin(FileSavePlugin.class);
        registerPlugin(NativeLogPlugin.class);
        NativeLog.catchCrashes(this);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this); // Capacitor 9: barre di sistema trasparenti, margini con env(safe-area-inset-*)
    }
}
JAVA

# Versione: 1.4.0 → versionCode 10400
IFS=. read -r MA MI PA <<<"$APP_VERSION"
CODE=$((MA * 10000 + MI * 100 + PA))
sed -i "s/versionCode [0-9]*/versionCode ${CODE}/; s/versionName \"[^\"]*\"/versionName \"${APP_VERSION}\"/" android/app/build.gradle

# Icone (incarico 02): segno "A" di Adnixus in lime su grafite (launcher) e in bianco pieno (barra notifiche).
# Lo stesso tracciato di brandMark() in static/js/icons.js.
RES=android/app/src/main/res
BRAND_PATH='M568 314h116l61 127-80 66-42-86-57 124 31 45-82 120H398Z M755 464l113 246H737l-85-120 31-47c22-31 46-58 72-79Z M626 642l46 68h-92Z'
brand_svg() { # $1 colore del segno, $2 sfondo ("none" o colore), $3 margine attorno al segno (unità del tracciato)
  local side=$((470 + 2 * $3)) # il segno occupa x 398–868, y 314–710: centro 633,512
  local x=$((633 - side / 2)) y=$((512 - side / 2))
  cat <<SVG
<svg xmlns="http://www.w3.org/2000/svg" viewBox="$x $y $side $side"><rect x="$x" y="$y" width="$side" height="$side" rx="$((side * 22 / 100))" fill="$2"/><path fill="$1" d="$BRAND_PATH"/></svg>
SVG
}
brand_svg '#c8ff47' '#0b0d10' 120 > /work/ic_launcher.svg
brand_svg '#ffffff' 'none' 30 > /work/ic_stat.svg
rm -rf "$RES/mipmap-anydpi-v26"
for pair in mdpi:48 hdpi:72 xhdpi:96 xxhdpi:144 xxxhdpi:192; do
  d=${pair%%:*}; s=${pair##*:}; n=$((s / 2))
  mkdir -p "$RES/mipmap-$d" "$RES/drawable-$d"
  convert -background none -density 300 /work/ic_launcher.svg -resize ${s}x${s} "$RES/mipmap-$d/ic_launcher.png"
  cp "$RES/mipmap-$d/ic_launcher.png" "$RES/mipmap-$d/ic_launcher_round.png"
  convert -background none -density 300 /work/ic_stat.svg -resize ${n}x${n} "$RES/drawable-$d/ic_stat_fitweek.png"
done
rm -f "$RES"/mipmap-*/ic_launcher_foreground.png

npx cap sync android >/dev/null
(cd android && ./gradlew --no-daemon -q assembleRelease)

UNSIGNED=android/app/build/outputs/apk/release/app-release-unsigned.apk
source "$KEY_ENV"
zipalign -f -p 4 "$UNSIGNED" /work/aligned.apk
apksigner sign --ks "$KEYSTORE" --ks-key-alias "$KEY_ALIAS" \
  --ks-pass "pass:${KEYSTORE_PASSWORD}" --key-pass "pass:${KEYSTORE_PASSWORD}" --out "/out/${STEM}.apk" /work/aligned.apk
# verify segnala come WARNING i file META-INF non firmati dallo schema v1: normali, non li stampiamo.
if ! verify_out=$(apksigner verify "/out/${STEM}.apk" 2>&1); then echo "$verify_out" >&2; exit 1; fi
rm -f "/out/${STEM}.apk.idsig"

SHA=$(sha256sum "/out/${STEM}.apk" | cut -d' ' -f1)
SIZE=$(stat -c %s "/out/${STEM}.apk")
cat > "/out/${STEM}-apk.json" <<JSON
{"version": "${APP_VERSION}", "version_code": ${CODE}, "server_url": "${APP_URL}", "size": ${SIZE}, "sha256": "${SHA}", "built_at": "$(date -Iseconds)", "app_id": "${APP_ID}", "channel": "${CHANNEL}"}
JSON
aapt dump badging "/out/${STEM}.apk" | grep -E "^(package|sdkVersion|targetSdkVersion|uses-permission)" || true

# App per l'orologio Wear OS (1.19, D-044), solo con l'app autonoma: stesso id e stessa chiave dell'app del
# telefono, altrimenti il Data Layer non le fa parlare. Va installata a mano sull'orologio (adb), una volta per
# versione: non è servita dal server e non si aggiorna da sola.
if [[ "$CHANNEL" == next ]]; then
  cp -r /src/wear android/wear
  for d in android/app/src/main/res/mipmap-*dpi; do # stessa icona dell'app del telefono
    mkdir -p "android/wear/src/main/res/$(basename "$d")" && cp "$d/ic_launcher.png" "android/wear/src/main/res/$(basename "$d")/"
  done
  printf "\ninclude ':wear'\n" >> android/settings.gradle # il file generato non finisce con un a capo
  (cd android && APP_ID="$APP_ID" APP_VERSION="$APP_VERSION" WEAR_VERSION_CODE="$CODE" ./gradlew --no-daemon -q :wear:assembleRelease)
  zipalign -f -p 4 android/wear/build/outputs/apk/release/wear-release-unsigned.apk /work/wear-aligned.apk
  apksigner sign --ks /secrets/fitweek-release.jks --ks-key-alias fitweek \
    --ks-pass "pass:${KEYSTORE_PASSWORD}" --key-pass "pass:${KEYSTORE_PASSWORD}" --out /out/fitweek-wear.apk /work/wear-aligned.apk
  apksigner verify /out/fitweek-wear.apk >/dev/null
  rm -f /out/fitweek-wear.apk.idsig
  aapt dump badging /out/fitweek-wear.apk | grep -E "^(package|sdkVersion|targetSdkVersion|uses-permission|uses-feature)" || true
fi

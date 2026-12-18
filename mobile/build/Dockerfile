# Builder per l'APK Android di FitWeek: Node 24 + JDK 21 + Android SDK 37 (Capacitor 9, P3.22). Nessuna
# installazione sull'host.
FROM node:24-trixie
RUN apt-get update && apt-get install -y --no-install-recommends openjdk-21-jdk-headless unzip imagemagick \
    && rm -rf /var/lib/apt/lists/*
ENV ANDROID_SDK_ROOT=/opt/android-sdk ANDROID_HOME=/opt/android-sdk
RUN mkdir -p $ANDROID_SDK_ROOT/cmdline-tools \
    && curl -fsSL -o /tmp/tools.zip https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip \
    && unzip -q /tmp/tools.zip -d $ANDROID_SDK_ROOT/cmdline-tools && mv $ANDROID_SDK_ROOT/cmdline-tools/cmdline-tools $ANDROID_SDK_ROOT/cmdline-tools/latest \
    && rm /tmp/tools.zip
ENV PATH=$PATH:$ANDROID_SDK_ROOT/cmdline-tools/latest/bin:$ANDROID_SDK_ROOT/platform-tools:$ANDROID_SDK_ROOT/build-tools/37.0.0
# build-tools 36.0.0: quella che AGP 9.4 chiede da sé; preinstallata per non scaricarla a ogni build
RUN yes | sdkmanager --licenses >/dev/null && sdkmanager --install "platform-tools" "platforms;android-37.0" "build-tools;37.0.0" "build-tools;36.0.0" >/dev/null
WORKDIR /work

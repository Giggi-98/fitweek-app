FROM python:3.12-slim
# Etichetta per togliere le immagini vecchie di FitWeek dopo ogni build (scripts/check.sh, e2e.sh, deploy.sh)
LABEL app.fitweek.image=fitweek
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 TZ=Europe/Rome
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
COPY static ./static
COPY resources ./resources
RUN mkdir -p /data/backups && useradd -u 10001 -m fitweek && chown -R fitweek:fitweek /data
USER fitweek
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/api/health', timeout=4)"]
# Indirizzi da cui fidarsi di X-Forwarded-For/-Proto (il proxy HTTPS): docker-compose.yml aggiunge quello del server
ENV FORWARDED_ALLOW_IPS=127.0.0.1
CMD ["uvicorn", "app.main:create_app", "--factory", "--host", "0.0.0.0", "--port", "8080", "--no-access-log", "--proxy-headers"]

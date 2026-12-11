FROM python:3.13-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt gunicorn
COPY server server
COPY web web
RUN useradd -r ns && mkdir /data && chown ns /data
USER ns
ENV NS_DATABASE=/data/neurosentinel.db NS_SECURE_COOKIES=1
EXPOSE 8000
# Must sit behind an HTTPS proxy. One worker: the login throttle is held in memory.
CMD ["gunicorn", "-w", "1", "--threads", "8", "-b", "0.0.0.0:8000", "server:create_app()"]

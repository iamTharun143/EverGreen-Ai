FROM python:3.14-slim
WORKDIR /app
COPY requirements.txt ./
RUN python -m pip install --no-cache-dir -r requirements.txt cryptography==51.0.1 && python -m pip install --no-cache-dir torch==2.14.1 torchvision==0.29.1 --index-url https://download.pytorch.org/whl/cpu
COPY run.py model-package.enc ./
USER 65532:65532
CMD ["python", "/app/run.py"]

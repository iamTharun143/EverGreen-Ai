FROM python:3.14-slim
WORKDIR /app
COPY ai/requirements.txt ./requirements.txt
RUN python -m pip install --no-cache-dir -r requirements.txt && python -m pip install --no-cache-dir torch==2.14.1 torchvision==0.29.1 --index-url https://download.pytorch.org/whl/cpu
COPY ai/model.py ai/service.py ./ai/
ENV FRESHFLOW_MODEL_LOCK=/models/model-lock.json
EXPOSE 8000
USER 65532:65532
CMD ["python", "-m", "uvicorn", "service:app", "--app-dir", "ai", "--host", "0.0.0.0", "--port", "8000"]

FROM python:3.12-slim-bookworm AS base
WORKDIR /srv
COPY mcp-server/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY mcp-server/server.py ./
# backendと同じUID。共有ボリュームの api_token (0600) を読むため。
RUN useradd -u 10001 -m wf
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
USER wf
EXPOSE 8001
CMD ["python", "server.py"]

FROM base AS test
USER root
COPY mcp-server/requirements-dev.txt ./
RUN pip install --no-cache-dir -r requirements-dev.txt
COPY mcp-server/tests /srv/tests
USER wf
CMD ["python", "-m", "pytest", "-q", "-p", "no:cacheprovider", "tests"]

FROM base AS runtime

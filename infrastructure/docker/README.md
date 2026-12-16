# Local containers

Run the root `docker-compose.yml` using the generated local environment file. All published ports bind to loopback. PostgreSQL, Redis and RustFS use named volumes and health checks. The storage initialization container assigns ownership of the data volume to the RustFS service account.

Sign in to the RustFS console on port 9001 with the generated `S3_ACCESS_KEY` and `S3_SECRET_KEY`. The readiness probe checks the storage service on port 9000. [RustFS Docker setup](https://docs.rustfs.com/en/installation/container/docker) and [readiness endpoint](https://docs.rustfs.com/en/operations/status-check)

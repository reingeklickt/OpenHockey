# Sicherungsdienst: postgres-backup-local plus age (BSD-3-Clause), damit Sicherungen verschlüsselt abgelegt werden können (#326).
# Ohne BACKUP_AGE_RECIPIENT verhält sich das Image wie das Original.
FROM prodrigestivill/postgres-backup-local:16@sha256:3bf33549cd42c2556b6d3024e52ec2f97ab7e2be4d6f9a656baed100336daea3
RUN apt-get update && apt-get install -y --no-install-recommends age && rm -rf /var/lib/apt/lists/*
# /backup.sh ruft "pg_dump" über den PATH auf; /usr/local/bin steht vor /usr/bin.
COPY --chmod=755 backup/pg_dump /usr/local/bin/pg_dump
COPY --chmod=755 backup/50-encrypt /hooks/50-encrypt

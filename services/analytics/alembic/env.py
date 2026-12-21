"""마이그레이션 Job: alembic upgrade head (DATABASE_URL, 동기 psycopg 드라이버)"""

import os

from sqlalchemy import create_engine

from alembic import context

url = os.environ["DATABASE_URL"].split("?")[0].replace("postgresql://", "postgresql+psycopg://", 1)
engine = create_engine(url)
with engine.connect() as conn:
    context.configure(connection=conn)
    with context.begin_transaction():
        context.run_migrations()

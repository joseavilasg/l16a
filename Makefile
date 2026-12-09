.PHONY: install lint format typecheck test check

install:
	uv sync --extra dev

lint:
	uv run --extra dev ruff check .
	uv run --extra dev ruff format --check .
	cspell lint "**/*"

format:
	uv run --extra dev ruff check --fix .
	uv run --extra dev ruff format .

typecheck:
	pyright

test:
	uv run --extra dev pytest --cov=l16a --cov-report=term-missing

check: lint typecheck test

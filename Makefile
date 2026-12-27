.PHONY: dev install lint format typecheck test check web-install web-lint web-format web-typecheck web-test web-spell web-check

dev:
	uv run --extra dev l16a review --host 127.0.0.1 --port 8000

install:
	uv sync --extra dev
	pnpm --dir web install

lint:
	uv run --extra dev ruff check .
	uv run --extra dev ruff format --check .
	cspell lint "**/*"

format:
	uv run --extra dev ruff check --fix .
	uv run --extra dev ruff format .

	pnpm --dir web run format

typecheck:
	pyright

test:
	uv run --extra dev pytest --cov=l16a --cov-report=term-missing

web-install:
	pnpm --dir web install

web-lint:
	pnpm --dir web run lint
	pnpm --dir web run spell

web-format:
	pnpm --dir web run format

web-typecheck:
	pnpm --dir web run typecheck

web-test:
	pnpm --dir web run test

web-spell:
	pnpm --dir web run spell

web-check: web-lint web-typecheck web-test

check: lint typecheck test web-check

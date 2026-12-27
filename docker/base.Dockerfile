# syntax=docker/dockerfile:1

# ─── SpikeClip Base Image ───
# Pre-installed with FFmpeg and pnpm for fast builds
FROM node:22-alpine AS base

# Install system dependencies
RUN apk add --no-cache \
    ffmpeg \
    curl \
    postgresql-client

# Enable pnpm
RUN corepack enable && corepack prepare pnpm@9.0.0 --activate
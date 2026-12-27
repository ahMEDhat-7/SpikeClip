-- Preferred interface locale (English / Arabic) persisted per user.
ALTER TABLE "User" ADD COLUMN "preferredLocale" TEXT;

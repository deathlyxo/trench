-- Coin pictures for the HQ site. The extension already finds each coin's picture (_shared/images.ts) and sends it
-- with its trades; record-trade keeps it here. tokens is readable by everyone (RLS), written only by the server.
alter table public.tokens
  add column image_url text check (char_length(image_url) <= 500 and image_url ~ '^https://');

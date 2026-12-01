-- Mision 9.4: huella de los datos con los que se creo un pedido desde la consola. Si llega otro
-- intento con la misma clave pero con datos distintos, se avisa en lugar de ignorar los cambios.

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS idempotency_hash TEXT;

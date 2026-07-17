-- PL/pgSQL function to calculate dot product of two double precision arrays.
-- Since the embeddings are unit vectors, this computes their cosine similarity directly.

CREATE OR REPLACE FUNCTION dot_product(a DOUBLE PRECISION[], b DOUBLE PRECISION[])
RETURNS DOUBLE PRECISION AS $$
DECLARE
  val DOUBLE PRECISION := 0;
  i INT;
  len INT;
BEGIN
  len := array_length(a, 1);
  FOR i IN 1..len LOOP
    val := val + a[i] * b[i];
  END LOOP;
  RETURN val;
END;
$$ LANGUAGE plpgsql IMMUTABLE STRICT;

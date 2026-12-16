-- checkpoint
CREATE TABLE checkpoint (
  case_id text NOT NULL,
  seq integer NOT NULL,
  body text NOT NULL,
  signature text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (case_id, seq)
);
GRANT SELECT, INSERT ON checkpoint TO cp;

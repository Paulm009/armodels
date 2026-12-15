CREATE TABLE target_assets (
  name TEXT PRIMARY KEY,
  metadata TEXT NOT NULL,
  contrast_score REAL
);

CREATE INDEX campanas_local_id_idx ON campanas(local_id);
CREATE INDEX imagenes_objetivo_campana_id_idx ON imagenes_objetivo(campana_id);
CREATE INDEX contenidos_campana_id_idx ON contenidos(campana_id);
CREATE INDEX eventos_campaign_date_idx ON eventos(campaign_id, campaign_version, client_time);

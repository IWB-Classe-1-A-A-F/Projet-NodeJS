-- recherche plein texte sur le titre et le résumé des carnets.
-- L'expression de l'index est EXACTEMENT celle que produit whereTextSearch(["title", "summary"], ...)
-- en français : PostgreSQL ne peut utiliser l'index que si les deux sont identiques.
CREATE INDEX journeys_fulltext ON journeys
  USING gin (to_tsvector('french', coalesce(title, '') || ' ' || coalesce(summary, '')));
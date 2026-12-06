-- un commentaire supprimé (suppression logique) n'apparaît dans aucune liste ni aucun compte.
-- Cette vue ne contient que les commentaires visibles : les requêtes qui comptent ou listent
-- les commentaires la lisent à la place de la table, sans pouvoir oublier le filtre.
CREATE VIEW visible_comments AS
  SELECT * FROM comments WHERE deleted_at IS NULL;
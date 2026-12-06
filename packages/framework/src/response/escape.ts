// Échappement HTML/XML : à utiliser pour tout texte fourni par un utilisateur avant de
// l'insérer dans un document HTML ou XML (par exemple le contenu d'un commentaire).
// Le « & » est remplacé en premier, pour ne pas échapper deux fois les autres entités.

export const escapeHtml = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
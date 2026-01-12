# 🖥️ Serenity Desktop

Cette partie du projet contient l'application de bureau principale pour **Serenity**.

## 🚀 Lancement Rapide

```bash
npm install
npm run dev
```

## 🛠️ Commandes Disponibles

| Commande | Description |
| :--- | :--- |
| `npm run dev` | Lance l'application en mode développement avec Hot Reloading. |
| `npm run build` | Compile l'application pour la production (multi-plateforme). |
| `npm run postinstall` | Installe les dépendances natives d'Electron. |

## 📁 Structure du Projet

- `main/` : Code du processus principal Electron (gestion des fichiers, sécurité, fenêtres).
- `renderer/` : Interface utilisateur construite avec Next.js et Tailwind CSS.
- `resources/` : Icônes et assets de l'application.

## 🔒 Sécurité

L'application utilise un système de chiffrement local pour gérer les fichiers `.vault` et `.sv`. Le mot de passe maître n'est jamais stocké en clair.

---

## 🔗 Liens

| Projet | Lien |
| :--- | :--- |
| 🧩 **Extension Navigateur** | [github.com/Hydroxios/serenity-extension](https://github.com/Hydroxios/serenity-extension) |

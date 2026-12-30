# Partager et compiler cette version d'opencode

C'est une version modifiée d'[opencode](https://github.com/anomalyco/opencode), sous licence MIT (garde le fichier `LICENSE`). Ce n'est pas une version officielle.

Elle ajoute :

- les URL personnalisées et les serveurs locaux via `/connect` et `provider add` ;
- la détection de llama-server.

## 1. Partager le projet (toi)

### Option A : le code source (recommandé)

Donne ce lien à tes amis : <https://github.com/truekiwwy/opencode/tree/custom-providers>

Pour publier de nouvelles modifications, depuis le dossier du projet :

```sh
git add packages PARTAGE.md
git status
git commit -m "feat: ..."
git push
```

- Vérifie au `git status` que seuls les fichiers attendus sont listés, sans clé ni fichier `.env`.
- `git push` lance le lint et la vérification des types (environ une minute) : il faut Bun 1.4.4, voir section 2.

### Option B : envoyer seulement l'exécutable compilé

Le fichier est `packages\cli\dist\cli-windows-x64\bin\opencode.exe` (environ 265 Mo).

- Il ne fonctionne que sous Windows x64 avec un processeur récent (AVX2).
- Il n'est pas signé, donc Windows SmartScreen peut afficher un avertissement.
- Envoie son empreinte SHA-256 avec, pour que tes amis puissent comparer :

```powershell
Get-FileHash packages\cli\dist\cli-windows-x64\bin\opencode.exe
```

N'envoie jamais tes dossiers `~/.config/opencode` et `~/.local/share/opencode` : ils contiennent tes réglages, tes sessions et tes clés.

## 2. Compiler (tes amis)

### Prérequis

- Git
- Bun 1.4.4
- Environ 5 Go d'espace disque libre
- Une connexion internet (le build télécharge quelques fichiers)

Rust n'est pas nécessaire.

### Installer Bun

Windows (PowerShell) :

```powershell
iex "& {$(irm https://bun.sh/install.ps1)} -Version 1.4.4"
```

macOS ou Linux :

```sh
curl -fsSL https://bun.sh/install | bash -s "bun-v1.4.4"
```

Rouvre le terminal, puis vérifie la version :

```sh
bun --version
```

### Cloner le projet

```sh
git -c core.longpaths=true clone -c core.longpaths=true --depth 1 -b custom-providers https://github.com/truekiwwy/opencode.git opencode-custom
cd opencode-custom
bun install --frozen-lockfile
```

### Compiler

Windows :

```powershell
cd packages\cli
$env:OPENCODE_CHANNEL="local"
bun run build --single --skip-install --skip-web-ui
```

macOS ou Linux :

```sh
cd packages/cli
OPENCODE_CHANNEL=local bun run build --single --skip-install --skip-web-ui
```

- `OPENCODE_CHANNEL=local` est important : il sépare les sessions et le service d'arrière-plan de ceux d'un opencode officiel, et désactive la mise à jour automatique, qui remplacerait sinon cette version.
- La configuration dans `~/.config/opencode` reste partagée avec la version officielle.
- `--skip-web-ui` : l'interface web n'est pas incluse.
- Pour un processeur ancien sans AVX2, ajoute `--baseline`. Le dossier de sortie finit alors par `-baseline` (`cli-windows-x64-baseline`) : adapte le chemin dans la section 3.

Le résultat se trouve dans `packages/cli/dist/cli-<systeme>-<architecture>/bin/opencode` (`opencode.exe` sous Windows), par exemple `cli-windows-x64`, `cli-linux-x64` ou `cli-darwin-arm64`. Seul Windows x64 a réellement été testé.

## 3. Installer sous le nom opencode-custom

Ce nom évite le conflit avec un opencode officiel. Lance ces commandes depuis `packages/cli`.

Windows :

```powershell
New-Item -ItemType Directory -Force "$HOME\.local\bin" | Out-Null
Copy-Item dist\cli-windows-x64\bin\opencode.exe "$HOME\.local\bin\opencode-custom.exe"
```

macOS ou Linux :

```sh
mkdir -p ~/.local/bin && cp dist/cli-*/bin/opencode ~/.local/bin/opencode-custom
```

Le dossier `.local/bin` doit être dans le `PATH`. Vérifie avec cette commande, qui doit afficher un numéro comme `2.7.0-custom.<date>` :

```sh
opencode-custom --version
```

## 4. Ajouter un modèle

```sh
opencode-custom provider add http://127.0.0.1:8080 --name "Ma box"
opencode-custom provider add --type ollama http://127.0.0.1:11434
```

Si le serveur ne liste pas ses modèles ou n'indique pas la taille de son contexte :

```sh
opencode-custom provider add <url> --model <id> --context 65536
```

Pour supprimer un fournisseur :

```sh
opencode-custom provider remove ma-box
```

Dans l'interface, tu peux aussi taper `/connect` puis choisir "Custom URL or local server".

Prends un modèle avec au moins 48k de contexte, idéalement 64k : le prompt de base d'opencode est volumineux. Chaque ami utilise ses propres clés API.

## 5. Mettre à jour

Toi, tu pousses de nouveaux commits. Tes amis arrêtent le service, récupèrent le code et recompilent. Sous Windows, l'exécutable ne peut pas être remplacé pendant qu'il tourne.

Depuis le dossier `opencode-custom` :

```sh
opencode-custom service stop
git pull
bun install --frozen-lockfile
```

Ensuite, recompile (section 2) puis recopie l'exécutable (section 3).

## 6. Dépannage

| Problème | Solution |
| --- | --- |
| `This script requires bun@^1.4.4` | Installe la bonne version de Bun. |
| `Filename too long` pendant le clone | Utilise la commande de clone avec `core.longpaths`. |
| La copie de l'exécutable est refusée (fichier en cours d'utilisation) | Ferme opencode-custom et lance `opencode-custom service stop`. |
| `No models found` | Vérifie que le serveur tourne et répond sur `/models`, ou passe `--model`. |

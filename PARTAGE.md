# Partager et compiler cette version d'opencode

C'est une version modifiée d'[opencode](https://github.com/anomalyco/opencode), sous licence MIT (garde le fichier `LICENSE`). Ce n'est pas une version officielle.

Elle ajoute :

- les URL personnalisées et les serveurs locaux via `/connect` et `provider add` ;
- la détection de llama-server ;
- la [reprise automatique](README.md#reprise-automatique) après une erreur du fournisseur.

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
- Ton ami doit désinstaller l'opencode officiel, puis placer le fichier sous le nom `opencode.exe` dans un dossier de son `PATH`.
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

## 3. Compiler et installer

Cette version **remplace l'opencode officiel** et s'installe sous le nom `opencode`. La configuration dans `~/.config/opencode` est conservée. Les sessions et connexions de la version officielle restent sur le disque mais n'apparaissent pas dans celle-ci.

Windows, depuis le dossier `opencode-custom` :

```powershell
powershell -ExecutionPolicy Bypass -File .\install-custom.ps1
```

Le script compile, arrête le service, désinstalle la version officielle (npm, Bun, Scoop, script d'installation), copie l'exécutable dans `$HOME\.local\bin` et ajoute ce dossier au `PATH`. S'il signale un autre `opencode` restant (winget, Chocolatey...), désinstalle-le avec l'outil qui l'a installé.

Pour un processeur ancien sans AVX2, ajoute `--baseline` à la fin de la commande.

macOS ou Linux (désinstalle d'abord la version officielle avec l'outil qui l'a installée) :

```sh
cd packages/cli
OPENCODE_CHANNEL=local bun run build --single --skip-install --skip-web-ui
mkdir -p ~/.local/bin && cp dist/cli-*/bin/opencode ~/.local/bin/opencode
rm -f ~/.opencode/bin/opencode
mkdir -p ~/.config/opencode/plugins && cp ../../extras/auto-resume.ts ~/.config/opencode/plugins/
```

Le dossier `.local/bin` doit être dans le `PATH`.

- `OPENCODE_CHANNEL=local` désactive la mise à jour automatique, qui remettrait sinon la version officielle. Le script Windows le fait déjà.
- `--skip-web-ui` : l'interface web n'est pas incluse.
- Seul Windows x64 a réellement été testé.

Ouvre un nouveau terminal et vérifie avec cette commande, qui doit afficher un numéro comme `2.7.0-custom.<date>` :

```sh
opencode --version
```

## 4. Ajouter un modèle

```sh
opencode provider add http://127.0.0.1:8080 --name "Ma box"
opencode provider add --type ollama http://127.0.0.1:11434
```

Si le serveur ne liste pas ses modèles ou n'indique pas la taille de son contexte :

```sh
opencode provider add <url> --model <id> --context 65536
```

Pour supprimer un fournisseur :

```sh
opencode provider remove ma-box
```

Dans l'interface, tu peux aussi taper `/connect` puis choisir "Custom URL or local server".

Prends un modèle avec au moins 48k de contexte, idéalement 64k : le prompt de base d'opencode est volumineux. Chaque ami utilise ses propres clés API.

## 5. Mettre à jour

Toi, tu pousses de nouveaux commits. Tes amis ferment opencode, puis depuis le dossier `opencode-custom` :

```sh
git pull
```

Sous Windows, relance le script de la section 3. Sous macOS ou Linux, lance `opencode service stop`, `bun install --frozen-lockfile`, puis les commandes de la section 3.

## 6. Dépannage

| Problème | Solution |
| --- | --- |
| `This script requires bun@^1.4.4` | Installe la bonne version de Bun. |
| `Filename too long` pendant le clone | Utilise la commande de clone avec `core.longpaths`. |
| La copie de l'exécutable est refusée (fichier en cours d'utilisation) | Ferme opencode et lance `opencode service stop`. |
| `No models found` | Vérifie que le serveur tourne et répond sur `/models`, ou passe `--model`. |

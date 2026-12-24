# Servidor da Mesa dos Amigos

O servidor de produção roda no PC do mestre, numa pasta separada do
repositório de desenvolvimento: `C:\Users\Usuario\MesaServer`, um `git worktree`
na branch `mesa/servidor`. Ele tem contêineres, banco e uploads próprios, e
não mexe no stack de desenvolvimento.

## Os arquivos desta pasta

| Arquivo | Para que serve |
|---|---|
| `compose-override.yml` | Dá nomes `mesa-*` aos contêineres. Copie para a raiz do servidor com o nome `docker-compose.override.yml` (o git ignora esse nome, por isso o modelo tem outro). |
| `env.mesa.example` | Modelo do `.env` de produção. Copie para `.env` na raiz do servidor e troque os `TROQUE_POR_*`. |
| `abrir-mesa.cmd` | Clique duplo antes de jogar: liga o Docker, sobe a mesa, confere a Tailscale e guarda um backup. |
| `fechar-mesa.cmd` | Clique duplo depois de jogar: guarda um backup e para os contêineres. Opcional. |
| `update.sh` | Atualiza o servidor com o `main` e os ícones locais, e reconstrói. |

## Primeira instalação

1. Criar a pasta do servidor, a partir do repositório de desenvolvimento:
   ```bash
   git branch mesa/servidor mesa/quick-fixes
   git worktree add /c/Users/Usuario/MesaServer mesa/servidor
   ```
2. Na pasta do servidor, copiar `deploy/mesa/compose-override.yml` como `docker-compose.override.yml` na
   raiz e `deploy/mesa/env.mesa.example` para `.env`, trocando a senha do banco
   (32 caracteres hex) e o `SESSION_SECRET` (64).
3. `docker compose up -d --build`, depois abrir `http://127.0.0.1:8088/setup` e
   criar a conta de admin. O token de setup está em
   `docker compose logs backend | grep "setup token"`.
4. Publicar na Tailscale e ajustar o `CORS_ORIGIN` (seção abaixo).

## Publicar na Tailscale

Só o dono da conta faz isto, uma vez:

1. Abrir o aplicativo da Tailscale (o ícone perto do relógio) e entrar na conta.
2. No painel, em <https://login.tailscale.com/admin/dns>, ligar **MagicDNS** e
   **HTTPS Certificates**. O nome da máquina passa a constar num registro
   público de certificados; o site continua fechado a quem não tem acesso.
3. No PowerShell:
   ```powershell
   & 'C:\Program Files\Tailscale\tailscale.exe' serve --bg http://127.0.0.1:8088
   ```
   O `--bg` mantém a publicação depois de reiniciar o PC. Para ver o endereço:
   `serve status`; para tirar do ar: `serve --https=443 off`.
4. Pôr esse endereço, sem barra no fim, no `CORS_ORIGIN` do `.env`. Se ele
   mudou, `docker compose up -d` na pasta do servidor.
5. Opcional: no menu do ícone, **Preferences → Run unattended**, para continuar
   conectado sem ninguém com a sessão do Windows aberta. A chave da máquina
   vence em 180 dias; no painel, em Machines, dá para desligar o vencimento.

### Dar acesso a um amigo

1. No painel, em **Machines**, abrir o menu desta máquina e escolher **Share**.
   Mandar o link do convite; cada um vale para uma pessoa e 30 dias.
2. O amigo cria uma conta na Tailscale, instala o aplicativo no computador em
   que vai jogar, abre o link e aceita.
3. Com a Tailscale ligada, ele abre o endereço `https://….ts.net` inteiro; o
   nome curto não funciona para ele.
4. No QuestForge VTT, criar a conta dele em **Admin → Usuários → Criar
   usuário** e passar a senha temporária, que só aparece uma vez.

## Atualizar o servidor

Depois de juntar o trabalho ao `main` no repositório de desenvolvimento (o script também copia os ícones de `frontend/public/icons/local`, que ficam fora do git):

```bash
cd /c/Users/Usuario/MesaServer
bash deploy/mesa/update.sh
```

## Compêndio (regras dos livros)

Os dados do compêndio ficam em `materiais/.compendio/data` no repositório de
desenvolvimento, fora do git. Para levá-los ao banco de produção, na pasta do
servidor (o banco só é alcançável dentro da rede do Compose, por isso o
comando roda num contêiner de uso único do backend, com a pasta montada só
para leitura):

```bash
docker compose run --rm -v "/c/Users/Usuario/Projects/CozyVTT/materiais/.compendio/data:/compendio:ro" backend node dist/compendium/cli.js import /compendio
```

Uma entrada ou criatura que você corrigiu no app fica como está; o relatório
lista quais pulou. Acrescente `--force` (depois de `/compendio`) para
sobrescrever também essas.

## Backups

Todo dia às 04:00 a tarefa agendada "Mesa - Backup" roda
`deploy/mesa/backup.sh`, que guarda o banco e os uploads em
`C:\Users\Usuario\MesaBackups` por 30 dias. Se o PC estiver desligado nessa
hora, roda quando ele voltar. O resultado de cada dia fica em
`MesaBackups\backup.log`. Para registrar a tarefa de novo:
`powershell -ExecutionPolicy Bypass -File deploy\mesa\install-backup-task.ps1`.

## Restaurar um backup

Os backups ficam em `C:\Users\Usuario\MesaBackups`: o banco em `db\` e os
uploads em `uploads\`. Para voltar a um dia, na pasta do servidor:

```bash
# O banco (pede confirmação e substitui o banco atual)
./backend/scripts/restore.sh /c/Users/Usuario/MesaBackups/db/cozyvtt_AAAAMMDD_HHMMSS.sql.gz
# Os uploads, com o stack parado
docker compose stop
rm -rf backend/uploads && tar -xzf /c/Users/Usuario/MesaBackups/uploads/uploads_AAAAMMDD_HHMMSS.tar.gz -C backend
docker compose up -d
```

Use o banco e os uploads do mesmo dia.

## Se o site não abrir

- Rode `abrir-mesa.cmd`: ele tenta resolver o comum e diz o que faltou.
- O Docker Desktop está aberto? Ele precisa abrir junto com o Windows
  (Settings → General → "Start Docker Desktop when you sign in").
- `docker compose ps` na pasta do servidor: os quatro `mesa-*` estão `Up`?
- `curl http://127.0.0.1:8088/api/setup/status` responde? Se sim, o problema
  é a Tailscale: `tailscale serve status` deve mostrar o endereço publicado.

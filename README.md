# Convite de Maria Bianca e Enderson

Convite em português com fotos, fontes locais, animações de entrada, música, localização da cerimônia e da recepção. Inclui painel do casal, confirmação pública de presença, acompanhantes, lista de presentes e mensagens preenchidas no WhatsApp.

A aplicação suporta **Vercel + Turso** em produção e **SQLite local** em desenvolvimento. O visual do convite é o mesmo nas duas opções.

## Começar

Requer Node.js **24.11 ou superior na linha 24 LTS** e npm. SQLite já vem no Node; não é preciso instalar um servidor de banco.

```powershell
npm ci
Copy-Item .env.example .env
npm run admin:create
npm start
```

O comando `admin:create` pede usuário e senha com entrada oculta (mínimo de 12 caracteres). Não existe senha padrão nem cadastro público. Execute novamente com o mesmo usuário para redefinir a senha e encerrar suas sessões. Também aceita `ADMIN_USERNAME` e `ADMIN_PASSWORD` temporários no ambiente para provisionamento; nunca coloque a senha no repositório ou em argumentos do terminal.

- Convite: `http://127.0.0.1:4173/`
- Painel: `http://127.0.0.1:4173/admin`

No painel, configure **Contato do casal**, cadastre convidados e presentes e use **Copiar convite** para compartilhar o mesmo link com todos. Os convidados também podem se cadastrar ao confirmar no site. Nenhum convidado ou presente fictício é inserido no banco da aplicação. As massas dos testes são temporárias e isoladas.

## Como usar

**Convidados:** cadastro e edição com nome, telefone e limite de acompanhantes (0 a 20), pesquisa por nome, filtros de resposta, acompanhantes confirmados e presente escolhido. Os indicadores distinguem número de convites e número de pessoas confirmadas, incluindo acompanhantes. Nomes são normalizados sem acentos/espaços extras para bloquear duplicados; telefones também têm unicidade. Números de 10/11 dígitos sem `+` são brasileiros e recebem `55`; outros países devem começar com `+` e seu código. Para homônimos, use o nome completo com um identificador que os diferencie.

**Confirmação sem link individual:** todos abrem o mesmo endereço do convite. Na primeira confirmação, a pessoa informa nome completo e telefone com DDD. O site cria uma sessão HttpOnly de até 30 dias para atualizar a resposta no mesmo navegador. Um cadastro prévio do casal é aproveitado se o nome e o telefone coincidirem; se o cadastro não tinha telefone, ele é preenchido. Uma resposta já registrada não é reaberta apenas por nome e telefone: use a sessão original ou peça ao casal para alterar pelo painel. Links antigos continuam compatíveis, mas não são gerados pela interface.

**RSVP:** os botões originais do convite abrem um formulário com nome e resposta atual. O convidado pode confirmar ou recusar e atualizar a resposta. Acompanhantes têm nome obrigatório e não podem exceder o limite. Recusar remove os acompanhantes; uma reserva de presente existente permanece até o casal liberá-la. Se a sessão mudar em outra aba, o envio verifica a identidade exibida antes de gravar.

**Presentes:** nome, descrição, URL da imagem, preço opcional em reais e link opcional para loja. Sem imagem, aparece um coração; imagens que falharem têm a mesma alternativa. Status derivado: reservado se houver reserva; disponível se ativo e sem reserva; indisponível se desativado e sem reserva. Desativar preserva reservas existentes. O casal pode liberar uma reserva para permitir nova escolha. Excluir convidado ou presente remove a reserva associada após confirmação na interface.

A lista pode ser consultada por qualquer visitante pelo botão **Lista de presentes** do convite geral, sem link individual. O endpoint público `/api/gifts` retorna só os dados dos presentes e sua disponibilidade, sem nomes de convidados, tokens ou autores de reservas. Ao escolher um presente, a própria aba mostra o formulário **Confirmar presença e presente**. Nome e telefone são obrigatórios na primeira confirmação. A presença e a reserva são salvas na mesma transação: se o item ficou indisponível, nenhuma confirmação parcial é criada. O endpoint `/api/confirmation` cria ou aproveita um cadastro pendente, confirma a presença e reserva o item; novas confirmações têm limite de 30 tentativas por IP a cada 15 minutos. Sem presente, o mesmo fluxo confirma apenas a presença. Reservas exigem presença confirmada. O casal cadastra os itens em `/admin`; a lista pública oferece um atalho para esse painel protegido.

**WhatsApp:** após salvar a resposta ou escolher um presente, há um link oficial `wa.me` com nome, resposta/acompanhantes ou presente. Informe o número do casal com país e DDD, por exemplo `5585999999999`. O convidado precisa tocar em enviar dentro do WhatsApp. Não existe envio automático, integração paga ou uso da WhatsApp Business Platform.

**Atualizações:** painel e lista de presentes consultam o backend a cada 8 segundos enquanto a aba está visível. O painel pausa atualizações enquanto o formulário de edição está aberto. Não é streaming/WebSocket; uma reserva sempre é validada imediatamente no backend, independentemente dessa atualização visual.

## Importar CSV e Excel

Use **Importar convidados** ou **Importar presentes** no painel. Há modelos CSV para download. São aceitos CSV em UTF-8 (com ou sem BOM, vírgula ou ponto e vírgula, campos com aspas/quebras de linha) e Excel **.xlsx**, primeira aba. Arquivos antigos `.xls` precisam ser salvos como `.xlsx` ou CSV. Limite de 2 MB, 1000 linhas de dados e 20 MB descompactados para XLSX.

| Lista | Colunas em português | Regras |
| --- | --- | --- |
| Convidados | `nome`, `telefone`, `acompanhantes` | Só nome é obrigatório; telefone com DDD, acompanhantes inteiro de 0 a 20 |
| Presentes | `nome`, `descricao`, `imagem`, `valor`, `link`, `ativo` | Só nome é obrigatório; ativo: sim/não, true/false ou 1/0; padrão sim |

Também aceita cabeçalhos `name`, `phone`, `max_companions`, `description`, `image_url`, `price`, `external_url`, `active`, além de `limite_acompanhantes`. Não inclua colunas desconhecidas nem repita cabeçalhos. Descrição pode ter acento no cabeçalho.

Preços: `199,90` ou `199.90`, sem `R$` ou separador de milhar. Em CSV separado por vírgula, coloque o preço com vírgula entre aspas. No Excel, telefone deve ser uma célula de texto para preservar todos os dígitos.

Todas as linhas são validadas antes da gravação. Se houver dado inválido ou convidado repetido, a importação inteira é revertida; o erro informa a linha. Importação acrescenta registros; não sobrescreve pessoas existentes. Presentes podem ter nomes repetidos para permitir unidades separadas do mesmo item.

## Arquitetura e decisões

A estrutura original foi analisada antes das mudanças: `index.html`, `script.js`, `style.css`, `assets/` e um servidor HTTP estático `server.mjs`, sem framework, dependências ou banco. A pasta `.vercel` identifica um projeto existente, mas não havia API nem armazenamento remoto configurado. O README anterior estava vazio.

Foram preservados o HTML/CSS do convite, fotos, fontes, cores, links de mapas, música e seu controle de foco, animações, layout com unidades de contêiner e regras responsivas. Só os diálogos provisórios de presença e presentes foram conectados às novas funcionalidades. O painel reutiliza fontes e a paleta do convite; não foi introduzido framework.

```text
index.html + script.js + style.css + assets/  convite existente
guest.js + style.css                         formulários dos convidados
admin.html + admin.js + style.css            painel do casal
server.mjs                                  HTTP, arquivos públicos e cabeçalhos
backend/api.mjs                              autenticação e regras da API
backend/db.mjs                               esquema inicial e transações
backend/schema.mjs                           esquema compartilhado SQLite/libSQL
backend/turso.mjs                            cliente remoto assíncrono e transações
backend/config.mjs                           seleção automática local/remoto
api/index.js                                 entrada da Vercel Function
vercel.json                                  build, roteamento e cabeçalhos
backend/security.mjs                         scrypt, tokens, cookies e erros
backend/validation.mjs                       validação compartilhada no backend
backend/imports.mjs                          leitura e validação de CSV/XLSX
backend/create-admin.mjs                     provisionamento local
backend/backup.mjs                           cópia consistente do SQLite
tests/                                      API, concorrência e navegador
data/convite.sqlite                          banco privado, fora do Git
```

O backend aproveita o servidor Node.js existente. Usa `node:http`, `node:crypto` e `node:sqlite`, sem ORM. `read-excel-file` lê XLSX e `@libsql/client/web` conecta ao Turso por HTTP, sem carregar módulos nativos na conexão remota. CSV é processado localmente. Playwright é dependência de desenvolvimento, usada apenas nos testes de navegador. O SQLite local na versão 24.11 do Node pode emitir aviso experimental; os testes usam sua API real.

### Banco e relacionamentos

| Tabela | Campos e vínculos principais |
| --- | --- |
| `admins` | ID, usuário único, hash scrypt com salt e data de criação |
| `sessions` | hash do token, administrador (N:1), expiração de 12 horas |
| `login_attempts` | hash do IP, contador e janela de 15 minutos |
| `admin_setup` | hash de link temporário de configuração e expiração; só permite a primeira conta |
| `guests` | ID, nome, telefone, chave normalizada única, limite, token interno de sessão único |
| `rsvps` | convidado (1:0..1), confirmed/declined, data da resposta |
| `companions` | nome e convidado (N:1); trigger de limite e resposta confirmada |
| `gifts` | nome, descrição, imagem, preço em centavos, loja, ativo |
| `reservations` | convidado único e presente único (cada lado 1:0..1), data |
| `settings` | registro único com nome do casal nas mensagens e WhatsApp |

O esquema é criado automaticamente ao iniciar; o arquivo local usa versão 1 em `PRAGMA user_version`. No Turso, a inicialização exclui esse PRAGMA porque o serviço remoto não o permite. Status pendente é a ausência de RSVP. Disponibilidade de presentes é calculada pela associação com a reserva, evitando dois estados divergentes.

Reservas usam `BEGIN IMMEDIATE`, consulta de disponibilidade e inserção na mesma transação. Há `UNIQUE(gift_id)`, `UNIQUE(guest_id)`, foreign keys e trigger que rejeita presente inativo. São restrições do banco, além das validações da API. Uma repetição da mesma reserva pelo mesmo convidado é idempotente. O modo WAL e `busy_timeout` de 5 segundos permitem coordenação no disco local. Use **uma instância** Node com um volume local; não distribua o arquivo SQLite por NFS ou por várias máquinas.

No Turso, as reservas usam transação remota no modo `write`, compartilhada por todas as instâncias da Vercel. Importações e RSVP usam batch transacional: todos os comandos são enviados em uma única chamada e qualquer falha reverte o lote, evitando o timeout de transações interativas com muitas linhas. O limite de tentativas de login é incrementado com UPSERT/RETURNING atômico no banco remoto. O esquema é inicializado de forma idempotente; não sobrescreve contas ou dados já existentes.

### Segurança

- Administradores são criados pelo comando no servidor ou por um link de configuração temporário protegido, sem senha em texto puro ou conta padrão. O link inicial só permite criar a primeira conta e fica inutilizado quando ela existe.
- Sessões administrativas são armazenadas por hash, com cookies HttpOnly/SameSite=Strict e Secure em produção; logout e redefinição de senha revogam sessões.
- Login tem limite persistente de 10 tentativas por IP a cada 15 minutos e limite de hashes simultâneos.
- Toda mutação exige cabeçalho próprio e verifica origem/site; não há CORS aberto.
- Todas as rotas administrativas de dados validam sessão no servidor. `/admin` e seu HTML contêm apenas a interface vazia; os dados são buscados após autenticação.
- A confirmação inicial é pública, com nome, telefone e confirmação explícita. Atualizações posteriores usam o cookie emitido nesse navegador. Listas de convidados, telefones, tokens e autores das reservas não são expostos pela API de convidados.
- Senhas e tokens não são registrados pelo servidor. Tokens de sessão de convidados ficam no banco privado; proteja backups e o acesso ao volume.
- SQL preparado, validação de nomes, limites, preços, URLs HTTP/HTTPS, escaping no frontend, CSP e Referrer-Policy. Imagens remotas não recebem o link do convite como Referer.
- Só uma lista explícita de arquivos e mídia é servida; `.env`, banco, backups, fontes do backend e dependências são bloqueados.

## Configuração

Copie `.env.example` para `.env`, que está ignorado no Git.

| Variável | Padrão / finalidade |
| --- | --- |
| `HOST` | `127.0.0.1`; use `0.0.0.0` em contêiner/rede interna |
| `PORT` | `4173` |
| `APP_ORIGIN` | `http://127.0.0.1:4173` em desenvolvimento; URL canônica HTTPS sem barra final em produção |
| `DATABASE_PATH` | `./data/convite.sqlite`; em produção, um volume persistente fora da pasta sincronizada |
| `TURSO_DATABASE_URL` | URL `libsql://…` do banco remoto; com ela, a aplicação usa Turso em vez do arquivo local |
| `TURSO_AUTH_TOKEN` | Segredo de acesso ao Turso; fica apenas no servidor |
| `ADMIN_SETUP_HASH` / `ADMIN_SETUP_EXPIRES` | Hash e expiração do link inicial provisionado na Vercel; não são a senha do casal |
| `NODE_ENV` | `development`; use `production` para cookies Secure e HSTS |
| `TRUST_PROXY` | `false`; só habilite com exatamente um proxy confiável que substitua/acrescente corretamente X-Forwarded-For |

Se abrir o servidor local por `localhost` ou outro endereço, ajuste `APP_ORIGIN` para esse endereço exato e reinicie. Na Vercel, `APP_ORIGIN` é opcional: sem ela, a API verifica a origem HTTPS do domínio roteado pela plataforma, inclusive previews. Se a definir, use a URL exata do ambiente correspondente. Não permita acesso direto ao Node próprio quando `TRUST_PROXY=true`.

Os dados da cerimônia, pais, fotos, música e links dos mapas continuam no objeto `convite` de `script.js`. O nome nas mensagens e o WhatsApp são editados pelo casal no painel. Mantenha `links.confirmacao` e `links.presentes` vazios para usar os formulários integrados.

## Custos e publicação

Node.js, SQLite e execução local não exigem assinatura. Na Vercel, o Turso mantém os dados fora do filesystem temporário das Functions. Ambos têm planos gratuitos sujeitos aos limites atuais: [Vercel Hobby](https://vercel.com/docs/plans/hobby), [Turso](https://turso.tech/pricing). O projeto não exige plano pago. Não há cobrança por mensagem de API do WhatsApp porque são links abertos pelo convidado.

### Produção na Vercel com Turso

1. Conecte o banco Turso ao projeto Vercel e disponibilize `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN` em **Settings → Environment Variables → Production**. Para previews, use preferencialmente outro banco. Nunca use prefixos públicos nas credenciais nem as copie para HTML ou JavaScript do navegador.
2. Publique o código com `vercel --prod` ou pelo repositório conectado. O `vercel.json` configura `npm run build`, saída `public/` e uma Function para `/api/*`; `/admin` abre o painel. Não há `npm start` contínuo nem Docker nesse fluxo.
3. O build copia somente HTML, CSS, JavaScript do navegador e mídia utilizada. Fonte do backend, banco, configurações e backups ficam fora do conteúdo estático publicado.
4. A primeira chamada à API cria as tabelas ausentes no Turso sem apagar dados. Nenhum arquivo SQLite é gravado em `/tmp`.
5. Crie a primeira conta pelo link de configuração temporário ou execute `npm run admin:create` com as credenciais Turso configuradas apenas no ambiente local de provisionamento. A interface pede usuário e senha de pelo menos 12 caracteres.
6. Configure o WhatsApp no painel e cadastre/importe os dados reais. Teste a confirmação pelo link geral e a reserva antes de compartilhar o convite.

Se tiver as credenciais do banco no `.env` local ignorado, gere um link válido por 24 horas:

```powershell
npm run admin:setup-link -- https://seu-convite.vercel.app
```

O comando persiste apenas o hash do token e exibe uma URL com fragmento. Na Vercel também é possível provisionar `ADMIN_SETUP_HASH` (SHA-256 de um token aleatório de 32 bytes em base64url) e `ADMIN_SETUP_EXPIRES` (epoch em milissegundos), fazendo novo deploy. Esse token só permite a primeira conta; a API verifica essa condição novamente dentro da transação. Link usado ou expirado não cria outra conta. Para recuperar uma conta existente, use `admin:create` no ambiente confiável, que também revoga as sessões anteriores.

Credenciais marcadas como Secret/Sensitive podem vir vazias em `vercel env pull`; o runtime da Vercel continua podendo usá-las. Não substitua as credenciais remotas por esses valores vazios. `.vercel/`, `.env`, dados, backups e build estão ignorados no Git. O computador local pode ficar desligado após o deploy.

### Produção com Node.js

1. Disponibilize um servidor com Node 24 LTS atualizado e armazenamento persistente local. Instale com `npm ci --omit=dev`.
2. Configure `NODE_ENV=production`, `APP_ORIGIN=https://seu-dominio`, `DATABASE_PATH` no volume persistente e `HOST/PORT` internos.
3. Execute `npm run admin:create` no servidor para criar a conta do casal, sem credenciais de exemplo.
4. Execute `npm start` com um gerenciador de processos/reinício e um proxy HTTPS apontando para a porta interna. Configure o proxy para aceitar só o domínio esperado e limitar uploads a 2 MB. O Node exige HTTPS na origem configurada em produção.
5. Configure o WhatsApp no painel, importe os dados reais, abra o link geral em janela anônima, confirme uma presença e reserve um presente de teste. Libere/remova os dados de teste pelo painel.
6. Só então compartilhe o link do convite. Configure backup regular e teste uma restauração antes do evento.

### Backups e restauração

**Turso:** o comando abaixo é destinado ao SQLite local. Para o banco remoto, use exportação/backup e recuperação oferecidos pelo Turso, verificando os limites do plano. Não confunda a cópia do banco local com um backup dos dados de produção.

```powershell
npm run db:backup
# Destino opcional (não pode existir):
npm run db:backup -- ./backups/antes-da-importacao.sqlite
```

Usa a API de backup do SQLite para obter uma cópia consistente mesmo com o servidor em execução, incluindo dados ainda no WAL. Não copie apenas o arquivo `.sqlite` enquanto o servidor estiver gravando. `backups/` é privado, ignorado no Git e nunca servido por HTTP; envie cópias a um destino protegido fora da máquina.

Para restaurar: pare completamente o servidor, preserve uma cópia de segurança da pasta de dados antiga (incluindo eventuais WAL/SHM), restaure o backup em **uma pasta nova**, aponte `DATABASE_PATH` para ele e reinicie. Isso evita combinar o arquivo restaurado com WAL/SHM antigos. Backups contêm nomes, telefones, hashes e tokens de sessão; restrinja acesso e remova os dados quando não forem mais necessários.

## Validação

```powershell
npm test
npm run test:browser
```

O primeiro comando usa o test runner do Node e bancos temporários reais: autenticação, logout, bloqueio de arquivos privados, CSRF, tentativas de login, CRUD, duplicados, compatibilidade de links antigos, confirmação pública sem link, confirmação/recusa/atualização, limite de acompanhantes no banco, isolamento, concorrência de reservas com requisições simultâneas, unicidade SQL, preços/URLs, imports CSV/XLSX com rollback, persistência e cookies de produção. Inclui o adaptador libSQL real, duas conexões/instâncias concorrentes, transações, rollback de batch, configuração da primeira conta e a lista de arquivos publicados pelo build.

O segundo usa Playwright com Google Chrome instalado (`channel: chrome`). Para outro executável Chromium, defina `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. Cobre painel, cadastro, importação, filtros, RSVP, acompanhantes, reserva, persistência após recarregar, mensagens `wa.me`, imagem indisponível, atualização do painel, música pausada ao perder foco e ausência de overflow em 390px. Capturas ficam em `test-results/`, fora do Git. Nenhum teste envia mensagem ou grava dados no banco real.

Referências técnicas: [SQLite no Node 24](https://nodejs.org/download/release/latest-v24.x/docs/api/sqlite.html), [leitor de Excel](https://github.com/catamphetamine/read-excel-file). A [barra da Vercel](https://vercel.com/docs/vercel-toolbar/managing-toolbar), quando presente, pode ser desativada em Settings → General → Vercel Toolbar; ela não faz parte do design do convite.

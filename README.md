# CRM operacional do Gestivo

Aplicação interna de marketing e vendas, modelada a partir de `GESTIVO_MASTER_CONTROL.xlsx`. Requer Node.js 24 ou mais recente e Docker com Compose para o PostgreSQL local.

## Iniciar o ambiente de desenvolvimento

1. Copie `.env.example` para `.env` e troque o mesmo valor de `replace-with-a-long-random-value` nos dois campos de senha.
2. Inicie o PostgreSQL desta aplicação.

       docker compose up -d crm-postgres

3. Instale as dependências.

       npm ci

4. Inicie a aplicação.

       npm start

5. Em um segundo terminal, registre o administrador inicial diretamente no banco.

       npm run admin:create -- admin@exemplo.com.br

   O comando grava o perfil de administrador como convite e imprime um link de ativação de uso único, válido por 24 horas. Abra o link no navegador do projeto para definir a senha. Se o link expirar antes da ativação, execute o mesmo comando novamente com o mesmo e-mail para renová-lo. Um administrador ativo impede outra criação.
6. Abra `http://localhost:4173` e entre com a conta ativada.

O servidor aplica as migrações ao abrir um banco vazio. O volume `crm-postgres-data` mantém os dados do banco local entre reinicializações. A porta `55439` e o nome `gestivo_crm_dev` isolam esse PostgreSQL dos outros bancos executados no computador.

## Entrar e liberar acesso

A primeira tela oferece somente login e solicitação de acesso. A solicitação registra nome e e-mail como pendentes, sem criar uma conta ou senha. O administrador inicial define sua senha pelo link de ativação e usa **Acessos** para aprovar ou recusar os pedidos.

Ao aprovar, o sistema cria uma conta pendente e mostra um link de ativação de uso único. Copie e compartilhe o link pelo canal escolhido pela equipe. O link expira em 24 horas. Ele não é enviado automaticamente por e-mail. O usuário define uma senha com pelo menos 12 caracteres para ativar a conta. A área **Acessos** também permite renovar o link, suspender um membro e liberar novamente uma conta suspensa.

As senhas são armazenadas com scrypt. Os navegadores recebem sessões aleatórias em cookies `HttpOnly` e `SameSite=Strict`; sessões expiram em sete dias e podem ser revogadas ao suspender um usuário.

## Conexão MCP para ChatGPT e Claude

### Usar MCP local no Windows

O adaptador em `local-mcp/` roda por stdio no computador e encaminha chamadas autenticadas ao endpoint HTTPS da VPS. Ele não acessa diretamente o PostgreSQL. Cada aplicativo usa um arquivo `.txt` separado em `%LOCALAPPDATA%\Gestivo\CRM MCP\chatgpt.txt` ou `%LOCALAPPDATA%\Gestivo\CRM MCP\claude.txt`. O arquivo contém a URL do MCP, uma chave de API e a permissão de escrita. Mantenha-o fora do repositório e não o compartilhe.

1. Entre no CRM e abra `https://crm-gestivo.bubassoftware.com.br/mcp-config`.
2. Crie uma conexão para cada aplicativo, baixe o arquivo `.txt` correspondente e mova cada um para o caminho indicado. A chave é mostrada somente uma vez no arquivo e vence em 365 dias. É possível revogá-la na mesma página.
3. Execute `npm ci` na pasta `CRM` e `npm run mcp:build-plugin` para atualizar o pacote local do ChatGPT.
4. No ChatGPT Desktop para Windows, atualize a lista de Plugins e instale **Gestivo CRM Local** na fonte local **Gestivo**. No Claude Desktop, adicione o servidor local na configuração do Claude, apontando para `local-mcp/server.mjs` com `--profile=claude`.
5. Reinicie o aplicativo desktop para iniciar a conexão.

O conteúdo de cada arquivo segue este formato:

       CRM_MCP_URL=https://crm-gestivo.bubassoftware.com.br/mcp
       CRM_MCP_TOKEN=gcrm_chave-gerada-pelo-CRM
       CRM_ENABLE_WRITES=true

O serviço da VPS precisa estar com `CRM_MCP_ENABLED=1`. O servidor armazena apenas o hash da chave, associa-a ao usuário e à empresa autenticados, registra o último uso e permite revogação. `CRM_ENABLE_WRITES=false` esconde as ferramentas de alteração no adaptador; o servidor também valida o escopo da chave em cada chamada.

O MCP local funciona enquanto o computador e o aplicativo desktop estiverem ativos; não atende ChatGPT web ou mobile. Ao alterar a lista de ferramentas, basta reiniciar a conexão do aplicativo. O MCP remoto continua disponível separadamente para clientes com OAuth compatível.

O CRM oferece um servidor MCP remoto em `/mcp`, no mesmo serviço Node.js e no mesmo PostgreSQL da aplicação. O endpoint é habilitado por `CRM_MCP_ENABLED=1`; ele vem desabilitado no exemplo de produção até que a publicação e a configuração dos conectores sejam feitas. Em produção, use o domínio HTTPS na porta 443.

O OAuth usa as contas existentes do CRM e exige autorização individual. Tokens de acesso, tokens de renovação e códigos de autorização são guardados somente como hashes no servidor. Clientes remotos registram callbacks HTTPS oficiais do ChatGPT ou Claude. O adaptador local registra um callback HTTP somente em 127.0.0.1, porta alta fixa, protegido por PKCE. O usuário autentica a própria conta e concede crm:read; para permitir alterações, também autoriza crm:write. Suspender uma conta revoga seus tokens MCP.

O formulário de autorização valida o `Origin` HTTPS contra `CRM_PUBLIC_URL`. Com `CRM_TRUST_PROXY=1`, o `Host` recebido pelo Node não é usado nessa checagem, pois o proxy reverso confiável pode reescrevê-lo.

Ferramentas de leitura disponíveis:

- `crm_perfil`: identifica a conta conectada;
- `crm_listar_leads` e `crm_obter_lead`;
- `crm_consultar_calendario`;
- `crm_consultar_producao`;
- `crm_consultar_performance`;
- `crm_consultar_metas`;
- `crm_consultar_relatorios_semanais`.

As consultas aplicam o `company_id` do token autenticado, excluem registros arquivados e limitam as páginas a 50 resultados. As chamadas ficam registradas em `mcp_audit_events`, sem guardar os argumentos nem o conteúdo dos registros.

Com `crm:write`, cada módulo também expõe ferramentas para criar, atualizar parcialmente e arquivar registros: `crm_criar_*`, `crm_atualizar_*` e `crm_arquivar_*`, para leads, calendário, produção, desempenho, metas mensais e relatórios semanais. As alterações passam pela mesma validação usada pela aplicação. Em atualizações, campos omitidos são preservados; envie uma string vazia para limpar um campo opcional. Arquivar é uma operação lógica que mantém o histórico. As ferramentas não aceitam `company_id`; o servidor usa a empresa vinculada ao token.

O MCP opera nos registros do CRM. Ele não gerencia usuários, convites, cobrança nem expõe acesso direto ao banco de dados.

Para conexão remota MCP, clientes ChatGPT compatíveis com servidores personalizados e Claude usam https://crm-gestivo.bubassoftware.com.br/mcp com OAuth. No ChatGPT Plus, use o adaptador local do Windows descrito acima no ChatGPT Desktop. Em cada cliente, entre com a conta do CRM e aprove os escopos solicitados. Conexões autorizadas somente para crm:read precisam ser reautorizadas para receber as ferramentas de escrita.

No servidor da VPS, configure `CRM_MCP_ENABLED=1` no `.env` privado para publicar o endpoint e reinicie o serviço. O banco continua interno à aplicação, sem expor a porta PostgreSQL à internet. Para desligar toda a integração, volte a variável para `0`.

## CRM

- **Funil comercial:** quadro e lista, qualificação, demonstrações, testes, follow-ups, assinaturas e cancelamentos.
- **Calendário e produção:** planejamento editorial, 30 datas de referência da planilha, etapas, prazos e responsáveis.
- **Performance:** métricas de Instagram, TikTok e YouTube por publicação.
- **Acompanhamento:** metas mensais, evolução de seguidores e relatório semanal com resultados calculados.
- **Persistência:** PostgreSQL, isolamento de registros por `company_id` da sessão autenticada e arquivamento com histórico preservado.

Os valores de assinatura são armazenados em `NUMERIC(14,2)`. Cada consulta operacional aplica a empresa obtida da sessão. Nenhuma tela ou formulário define o `company_id` usado pelo servidor.

## Banco local

Para parar o serviço sem apagar os dados:

    docker compose stop crm-postgres

Para iniciar de novo:

    docker compose start crm-postgres

O volume de desenvolvimento é independente dos outros bancos PostgreSQL que já rodam no computador.

## Preparar a VPS

A aplicação pode usar o PostgreSQL que já está instalado na VPS, com banco e usuário de aplicação isolados dos dados financeiros do Gestivo. A configuração não altera as tabelas do produto financeiro.

1. Conecte ao PostgreSQL com uma conta administrativa e execute `deploy/postgres-vps.sql` a partir desta pasta. O comando `\password` pede a senha do novo papel sem gravá-la nesse arquivo.
2. Copie `.env.production.example` para `.env` na VPS. Configure o domínio HTTPS e a conexão do banco nesse arquivo privado, fora do Git.
3. Instale Node.js 24 ou mais recente e as dependências com `npm ci --omit=dev`. Execute `npm run admin:create -- admin@exemplo.com.br` para criar o convite do administrador inicial. Abra o link impresso no domínio HTTPS da VPS para definir a senha. Se o link expirar, repita o comando com o mesmo e-mail antes de ativar a conta.
4. Mantenha o Node ligado apenas em `127.0.0.1:4173`. Configure o proxy HTTPS para encaminhar as requisições ao Node e substituir `X-Forwarded-For` pelo endereço real do cliente. Só então mantenha `CRM_TRUST_PROXY=1`.
5. Execute a aplicação como um serviço de sistema e proteja o arquivo `.env` contra leitura por outros usuários. Planeje backups PostgreSQL do banco isolado do CRM.

O `.env` contém senhas e fica excluído do Git. A integração de e-mail ainda não está configurada, então o administrador compartilha manualmente os links de ativação.

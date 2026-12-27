# ECOS YouTube Automation

Serviço inicial para autenticação OAuth do canal **ECOS DO INEXPLICÁVEL** e atualização do banner via YouTube Data API.

## Segurança
- Nunca coloque Client Secret, refresh token ou chaves no Git.
- Configure segredos como variáveis de ambiente no serviço de hospedagem.
- O OAuth deve ser autorizado pelo proprietário do canal.
- Não publica vídeos nem altera configurações editoriais.

## Variáveis de ambiente
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `GOOGLE_REDIRECT_URI` — callback exato cadastrado no Google Cloud
- `SESSION_SECRET` — valor aleatório forte
- `ADMIN_API_TOKEN` — token forte para proteger a operação administrativa de troca do banner
- `PORT` — fornecido pelo host

## Rotas
- `GET /health` — estado do serviço
- `GET /auth/google` — inicia autorização OAuth
- `GET /oauth2callback` — recebe o retorno OAuth
- `GET /auth/status` — informa se há autorização válida

## Limitação importante
A YouTube Data API permite enviar um banner e atualizar a configuração do banner. Ela não oferece um método público equivalente para trocar a foto de perfil do canal. A troca da foto de perfil precisará de um fluxo autorizado no YouTube Studio; este serviço não finge que consegue fazer isso por API.

## Deploy
O arquivo `render.yaml` descreve um Web Service no plano Free do Render e gera automaticamente `SESSION_SECRET` e `ADMIN_API_TOKEN`. O repositório precisa estar liberado em Render → Account Settings → Git Deployment Credentials. Configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` e `GOOGLE_REDIRECT_URI` como segredos no Render. O callback precisa ser exatamente `https://SEU-SERVICO.onrender.com/oauth2callback` e também cadastrado como URI de redirecionamento autorizado no OAuth Client do Google Cloud.

Use Node.js 20 ou superior. **Atenção:** os tokens OAuth ainda ficam apenas em memória e são perdidos em reinícios/deploys; não use como automação permanente até implementar armazenamento persistente seguro. O serviço atual é apenas para branding e não publica vídeos.

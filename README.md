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
- `PORT` — fornecido pelo host

## Rotas
- `GET /health` — estado do serviço
- `GET /auth/google` — inicia autorização OAuth
- `GET /oauth2callback` — recebe o retorno OAuth
- `GET /auth/status` — informa se há autorização válida

## Limitação importante
A YouTube Data API permite enviar um banner e atualizar a configuração do banner. Ela não oferece um método público equivalente para trocar a foto de perfil do canal. A troca da foto de perfil precisará de um fluxo autorizado no YouTube Studio; este serviço não finge que consegue fazer isso por API.

## Deploy
Use Node.js 20 ou superior. Configure as variáveis de ambiente no host antes de iniciar o OAuth.

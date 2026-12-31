# SAC

Painel do SAC da Águas do Rio. Abre em `index.html`, sem instalação.

Antes ficava em `bookcomercial-main/SAC.html`.

A cada alteração, aumente `VERSAO_SAC` e o selo `id="versao"` em `index.html`.
Não envie planilhas com dados para este repositório.

## Pasta conectada na Central de links

O painel não tem botão de conectar pasta. A pasta é conectada uma vez, na [Central de links](https://comercialadrclaude-adr.github.io/Central-Comercial/), e vale para todos os painéis do mesmo endereço (Chrome ou Edge).

- **Onde fica:** IndexedDB `aguas_central_pasta` (versão 1), loja `pasta`, chave `raiz`. Não mude esses nomes. A pasta que o painel guardava antes só é usada quando a Central não tem nenhuma.
- **Qual pasta é lida:** a subpasta com a palavra "SAC" no nome; a arrecadação vem da subpasta com "Arrecadação", na mesma pasta-raiz. A busca olha só o nome das pastas, até 3 níveis abaixo da conectada, e ignora as que começam com ponto. Sem achar, lê a pasta toda.
- **Permissão:** com "Permitir em todas as visitas" a pasta abre sozinha. Sem isso, aparece o botão "Carregar a pasta", e o primeiro clique em qualquer lugar também carrega.
- **Data embaixo do nome:** a data de modificação do arquivo mais recente entre os carregados.
- **Código:** `pasta-do-painel.js`, igual em todos os repositórios de painéis. Ao mudar, copie para os outros.

## Leitura rápida

- `leitor-planilha.js` (o mesmo arquivo no DRE e no SAC) abre cada planilha uma vez, descompacta em blocos e converte só as colunas usadas.
- O que já foi lido fica no navegador (IndexedDB `sac_leituras`), com a chave nome + tamanho + data + `VERSAO_SAC`. Arquivo que não mudou não é lido de novo.
- Mudou uma regra ou uma coluna lida? Aumente `VERSAO_SAC`: todos os arquivos são relidos uma vez.
- Nada sai do computador, e o navegador apaga as leituras de arquivos que não estão mais na pasta.

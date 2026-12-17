# Integridade do helper local GoTrue/Mailpit

Esta nota descreve o comportamento de `scripts/dev/gotrue-local.sh` na branch `nexus/gotrue-bootstrap-integrity`. É documentação do código atual, não evidência de integração completa nem aprovação para produção.

## Verificações implementadas

- O script aceita somente versões allowlisted e confere SHA-256 dos archives, dos binários extraídos e da árvore de migrações GoTrue (75 arquivos SQL).
- Antes da extração, lista os membros do tar e rejeita caminhos absolutos ou com `..`, links, tipos diferentes de arquivo regular/diretório e bits especiais. A extração ocorre em staging.
- As instalações são separadas por versão e digest do archive. `setup` valida o cache existente ou o artefato recém-extraído; `check` e `start` verificam GoTrue e Mailpit; `env` verifica GoTrue antes de executá-lo. A publicação durante `setup` usa lock e validação do destino sem sobrescrever uma instalação existente.

## Modelo de ameaça e limites

Essas verificações detectam downloads diferentes dos pins e alterações/corrupção do cache no momento em que ele é validado, além de reduzir riscos de traversal e links no archive. A confiança depende de o script, os hashes pinados e as ferramentas locais estarem íntegros. O lock coordena instâncias do helper que usam o mesmo diretório; não é uma barreira contra escritores externos.

A checagem acontece antes do uso, não monitora continuamente o processo. Não protege contra comprometimento do repositório ou dos pins, das ferramentas locais, nem contra alguém com privilégio de escrita que altere arquivos depois da validação e antes da execução. Portanto, não prova segurança de produção.

## Identificar um snapshot local para revisão

Em Linux/GNU, registre juntos o commit-base, o diff de arquivos rastreados e os hashes de arquivos não rastreados:

```bash
git rev-parse HEAD
git diff --binary --no-ext-diff --no-textconv HEAD | sha256sum
git status --short --untracked-files=all
git ls-files --others --exclude-standard -z | LC_ALL=C sort -z | xargs -0 -r sha256sum --
```

`git diff HEAD` inclui alterações staged e unstaged em arquivos rastreados. O último comando lista hashes de conteúdo dos arquivos não rastreados e não ignorados, em ordem estável. Guarde a saída completa: são identificadores separados, não uma atestação assinada de um único artefato. Arquivos ignorados ficam de fora; `sha256sum` não registra modos de execução nem metadados de symlink. Para identidade exata, prefira revisar um commit temporário limpo ou registre também modos e alvos de symlink.

A receita foi exercitada em um repositório Git sintético com alterações staged/unstaged, nomes de arquivo com espaços e nome iniciado por hífen; isso não é teste de integração do helper.

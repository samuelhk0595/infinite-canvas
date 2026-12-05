# Atlas — Excalidraw multiescala

Um único canvas, com as ferramentas do **Excalidraw 0.18.1** e uma câmera sem limites de porcentagem predefinidos. Você pode desenhar em escalas muito diferentes, salvar vistas e voltar a editar cada desenho na sua escala.

**Estado: implementação funcional experimental.** O núcleo de coordenadas, edição local, persistência e histórico está implementado e testado. Não é ainda uma substituição integral de todos os comportamentos do Excalidraw em qualquer combinação de escalas. Veja os limites abaixo.

## Executar

Requer **Node.js 22.12+** (ou 24+) e npm.

```bash
npm ci
npm run dev
```

Abra **http://127.0.0.1:5173**. O servidor escuta apenas a máquina local. A primeira abertura cria uma demonstração com quatro vistas, incluindo uma ampliação de `2^1200` — maior que o maior número finito representável por um `Number` JavaScript.

```bash
npm run build       # TypeScript + build de produção
npm run preview     # http://127.0.0.1:4173
npm test            # testes matemáticos, modelo, clipping e persistência
npm run test:e2e    # testes reais no Chrome via Playwright
npm run check       # build + testes unitários e Playwright
npm run test:production # smoke test contra `npm run preview` já iniciado
```

Os testes Playwright usam o Chrome instalado (`channel: 'chrome'`). Se necessário, instale-o com `npx playwright install chrome`, ou adapte `playwright.config.ts` para seu navegador. As fontes do Excalidraw e seu índice de cobertura Unicode são preparados localmente no `postinstall`; a aplicação não depende de um CDN de fontes.

## Usar

- **Roda do mouse / gesto de pinch do trackpad:** zoom sob o cursor.
- **Espaço + arraste**, ferramenta de mão ou botão central: deslocamento.
- **Shift + roda:** deslocamento horizontal.
- **+ / −:** zoom no centro; **Home:** origem.
- **Ctrl/Cmd + Z**, **Ctrl/Cmd + Shift + Z**: histórico global dos desenhos.
- **Ctrl/Cmd + S:** baixar o atlas completo.
- **Vistas:** guardar posição e escala, navegar entre elas e apresentar com as setas do teclado. **Esc** sai da apresentação.
- Ferramentas, seleção, propriedades, biblioteca, imagens, textos, setas e atalhos de desenho continuam sendo fornecidos pelo Excalidraw.

O zoom fica suspenso durante um desenho, edição de texto/pontos ou recorte de imagem. Isso evita alterar o referencial no meio de uma operação interna do editor.

## Salvar e importar

O documento e as imagens são salvos automaticamente em **IndexedDB** neste navegador e nesta origem. Nenhum desenho é enviado a um servidor.

- **`.atlas.json`**: documento completo, coordenadas exatas, imagens, câmera e vistas de todas as profundidades.
- **`.excalidraw`**: importação de cenas existentes. A exportação nativa contém **somente a cena local editável**, não todo o universo multiescala.
- **Exportar imagem** no menu usa a cena local do Excalidraw, não os fragmentos gigantes de contexto.
- Desfazer/refazer é mantido durante a sessão, com até 100 transações. O histórico não é persistido após recarregar.

**Exporte cópias `.atlas.json`.** Limpar os dados do navegador, trocar de perfil/origem ou usar uma janela temporária do Playwright pode remover ou isolar o salvamento local. `localhost`, `127.0.0.1` e portas diferentes possuem armazenamentos separados.

Importações inválidas são rejeitadas antes de substituir o atlas atual. Há limites de recursos de 100 MB por arquivo, 100 mil elementos e 10 mil vistas, além do orçamento de precisão descrito abaixo.

## Por que não apenas aumentar MAX_ZOOM?

A hipótese de um wrapper que apenas multiplica as coordenadas foi **insuficiente**. A implementação instalada do Excalidraw tem constantes não proporcionais à geometria (pontas de setas, padding, routing), estado de gestos em coordenadas locais e histórico que não entende rebasing. Reescrever os elementos em cada zoom também perderia precisão.

O Atlas usa uma arquitetura diferente:

1. **Documento canônico independente.** Cada elemento mantém sua geometria nativa, posição exata e expoente de escala. Navegar nunca reescreve o desenho.
2. **Coordenadas dyadic exatas.** `bigint × 2^expoente`. Não se calcula uma posição global ou ampliação global em `double`. É possível distinguir `1` de `1 + 2^-20000`.
3. **Câmera normalizada.** A parte fracionária do zoom fica em `[1, 2)`. A profundidade fica no expoente. O ponto sob o cursor é preservado exatamente no modelo a cada comando de zoom.
4. **Editor como projeção temporária.** Só elementos numericamente seguros entram no SDK. Clones independentes impedem as mutações internas do Excalidraw de alterar o documento canônico. As relações editáveis próximas são carregadas juntas.
5. **Renderização estável.** SVGs produzidos pelo próprio Excalidraw na escala nativa substituem seu canvas estático; seleção, hit testing, texto em edição e ferramentas continuam nativos. As pontas das setas e os traços não são regenerados em cada rebase. Textos muito ampliados passam a usar os contornos reais das fontes WOFF2 locais: curvas subdivididas conforme a viewport e recortadas antes de virar coordenadas SVG. Isso evita o limite do rasterizador de fontes do navegador, sem transformar as letras em caixas. A fonte legada Helvetica usa a Liberation Sans local, compatível em métricas, para manter o mesmo arquivo de fonte na renderização nativa e vetorial.
6. **Contexto gigante.** Retângulos, segmentos e polígonos são recortados antes de chegar ao SVG. As interseções de segmentos/polígonos mantêm aritmética exata/racional até a conversão para pixels.
7. **Histórico e ordenação globais.** Projeções não são edições. O z-order pertence ao documento, não aos índices fracionários temporários de uma região. Undo funciona depois de navegar para outra escala.
8. **Persistência própria.** Inteiros são serializados em strings hexadecimais, sem conversão intermediária para `Number`. Atualizações da câmera não removem objetos virtualizados.

Não foi copiado código do InfiniPaint. Não há fork nem patch escondido em `node_modules`.

## Limites conhecidos — importantes

- **Edição local, não edição simultânea irrestrita de todas as escalas.** Objetos desproporcionalmente grandes/pequenos ficam como contexto. Volte à escala deles para selecionar/editar. Selecionar tudo, busca, exports nativos e operações de grupo têm o escopo da projeção carregada.
- **Fidelidade em escalas extremas:** textos das fontes locais usam contornos vetoriais recortados, incluindo curvas e os vazios das letras. Há pequenas diferenças de antialiasing/hinting na transição do texto nativo para contornos. Emojis de fontes do sistema e fontes personalizadas sem arquivo local ainda dependem do navegador; o app avisa quando não pode gerar os contornos. Para outros objetos, curvas gigantes são aproximadas e imagens gigantes não têm renderização integral; preenchimentos e traços podem ser simplificados. O original não é descartado nem alterado. Não confundir isso com “todos os objetos permanecem pixel-perfect em qualquer zoom”.
- **Bindings multiescala:** setas, textos vinculados e movimento dos alvos são testados em escalas próximas. Conexões entre objetos separados por milhares de níveis não são editáveis integralmente no SDK; não foi implementado um router global de setas.
- **Precisão geométrica:** posição e escala usam aritmética exata; largura, curvas, pontos locais, ângulos, fontes e outros parâmetros ainda têm a precisão do Excalidraw. Deformações microscópicas de um único objeto gigantesco não têm precisão arbitrária.
- **Sem WebSocket/colaboração multiusuário nesta versão.** O diretório inicial estava vazio; não havia um servidor existente para integrar.
- **Apresentação:** navegação por vistas, sem interpolação cinematográfica entre profundidades.
- **Touchscreen:** edição nativa disponível, mas pinch de dois dedos ainda não foi integrado ao zoom multiescala. O pinch de trackpad que gera `wheel` funciona.
- **Recursos finitos:** não existe teto de porcentagem, mas coeficientes exatos têm orçamento de 2 milhões de bits por operação. Excedê-lo produz erro explícito, em vez de arredondar silenciosamente. Culling é uma varredura dos elementos, não um índice espacial distribuído.

## Validação executada

- Build de produção e TypeScript aprovados.
- **24 testes unitários + 28 testes Playwright aprovados.**
- Smoke test adicional do build de produção: navegação, desenho a `2^1200`, exportação completa, recarga do IndexedDB e verificação dos pixels de uma letra ampliada por eventos reais de roda, sem a API de diagnóstico do desenvolvimento.
- **`npm audit`: 0 vulnerabilidades** na instalação validada.

Detalhes e cobertura: [docs/VALIDATION.md](docs/VALIDATION.md).

## Estrutura

```text
src/engine/dyadic.ts      aritmética e serialização de coordenadas
src/engine/camera.ts      zoom ancorado e deslocamento
src/engine/document.ts    geometria, projeção, dependências e histórico
src/engine/clipping.ts    recorte exato de segmentos e polígonos
src/engine/text-outlines.ts    layout e contornos das fontes locais
src/engine/text-projection.ts  subdivisão adaptativa e clipping dos glifos
src/engine/editor.ts      adaptação do SDK, transações e autosave
src/engine/persistence.ts validação, IndexedDB e arquivos
src/components/WorldLayer.tsx  SVG nativo + contexto gigante + clipping de frames
src/components/VectorText.tsx  texto vetorial em ampliações extremas
src/App.tsx              interface, eventos, vistas e apresentação
src/engine/engine.test.ts testes unitários
tests/*.spec.ts           testes Playwright
```

Os pacotes `nanoid`, `lodash-es` e `katex` têm overrides explícitos para versões corrigidas de dependências transitivas. Execute `npm audit` ao atualizar dependências. O SDK mantém sua licença MIT e os demais pacotes/fontes mantêm suas respectivas licenças.

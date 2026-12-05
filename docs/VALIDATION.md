# Validação e decisões técnicas

Executada em 2026-12-05, Windows, Node 22.22.3, Chrome instalado, Playwright 1.65.2.

## Resultado

| Verificação | Resultado |
| --- | --- |
| `npm run build` | Aprovado (TypeScript + Vite) |
| `npm test` | 24/24 |
| `npm run test:e2e` | 28/28 |
| `npm run test:production` com preview ativo | Aprovado |
| `npm audit` | 0 vulnerabilidades |

O build emite avisos conhecidos de diretivas `use client` de dependências Radix em uma aplicação cliente. Isso não impede o build. O SDK em desenvolvimento pode emitir um aviso de Permissions Policy relacionado a `unload`. Nenhum `pageerror` ocorreu nos cenários monitorados.

## O que foi efetivamente testado

### Matemática/modelo

- Decodificação exata de doubles normais e subnormais, inclusive `Number.MIN_VALUE`.
- Distinção e cancelamento de `1 + 2^-20000`.
- Comparação de coordenadas positivas/negativas com expoentes muito distantes.
- 2.000 zooms sucessivos com âncoras diferentes: ponto sob o cursor idêntico no modelo antes/depois de cada operação.
- Navegação entre `2^-20000`, `1` e `2^20000` sem calcular a ampliação global em ponto flutuante.
- Deslocamento de um pixel numa escala microscópica junto de uma origem gigantesca.
- Independência entre a câmera e a geometria canônica.
- Escalonamento dos campos dimensionais de texto, setas/elbows e imagens; preservação de crop e lineHeight.
- Isolamento de mutações nativas em arrays e metadados de imagem.
- Culling por bounds, incluindo retângulo que envolve a viewport e linha que vai para a esquerda.
- Persistência de elementos em cinco profundidades, bookmarks e coordenadas exatas.
- Rejeição de arquivos corrompidos e orçamento de precisão excedido.
- Undo/redo independente da câmera.
- Segmentos e polígonos com coordenadas da ordem de `2^20000` recortados para pixels finitos.

### Chrome / integração com o SDK

- Demonstração, navegação por bookmarks e apresentação sem alterar o documento.
- Desenho real por mouse, seleção, Delete e undo/redo.
- Zoom pela roda em ambos os sentidos além dos limites nativos, mantendo a âncora.
- Criação real de retângulo, elipse e losango em escalas `1`, `2^-2000` e `2^2000`.
- Recarga do IndexedDB mantendo os três desenhos e retornando à vista correta.
- Texto digitado no editor, desenho livre e seta a `2^1200`.
- Download `.atlas.json` e importação recuperando todas as profundidades.
- Pan com Espaço + arraste, seguido de desenho no referencial correto.
- Projeções de escalas sobrepostas sem alterações canônicas nem entradas de histórico.
- Drag e resize reais após rebasing, preservando escala/posição canônicas.
- Imagem com asset binário, renderização, navegação profunda e reload.
- Texto vinculado e seta conectada a dois alvos: relações e geometria da seta acompanham o movimento do alvo.
- Copiar em uma escala e colar em outra (`2^1000`), mantendo edição e persistência.
- Importação inválida preserva o documento anterior e mostra erro.
- Z-order da cena residente sem remover escalas invisíveis; undo recupera a ordem.
- Stress de navegação a 20.000 níveis binários: nenhum erro de página ou atributo SVG não finito.

Alguns cenários de integração criam fixtures pelo SDK para isolar bindings/assets; os testes de desenho, texto, drag, resize, pan, roda e clipboard usam entradas reais de mouse/teclado. Os saltos gigantes de stress usam o mesmo método de câmera acionado pela interface, evitando milhões de eventos de roda artificiais.

### Build de produção

Teste independente da API de diagnóstico:

1. Abrir a aplicação compilada.
2. Navegar à vista `2^1200` pela interface.
3. Desenhar um novo retângulo com o mouse.
4. Baixar o documento e verificar 25 elementos e o expoente correto do novo elemento.
5. Recarregar e conferir que o documento foi restaurado.
6. Confirmar que `window.__atlas` não existe em produção.

## Regressão de fontes em zoom extremo

A investigação adicional reproduziu dois problemas distintos com um `H` em fonte 20:

- Em `2^12`, o elemento SVG `<text>` ainda existia, mas o pixel no interior da haste ficava da cor do fundo: o rasterizador do navegador deixava de pintar corretamente a fonte escalada.
- Em `2^20`, o renderer de contexto substituía o texto por uma caixa genérica. O registro canônico permanecia com `isDeleted: false`, texto original e a mesma revisão; era desaparecimento visual, não exclusão nesses casos.

Correção: extrair contornos WOFF2 com Fontkit, preservar o baseline do Excalidraw e usar de Casteljau adaptativo + clipping exato/racional antes de converter para pixels. A câmera nunca participa do layout da fonte. Helvetica recebe uma fonte local determinística, Liberation Sans, carregada antes da inicialização do SDK, evitando troca tardia de métricas.

Novos testes verificam **pixels**, não apenas a existência de nós de texto:

- Nas oito famílias locais (IDs 1, 2, 3, 5, 6, 7, 8, 9), localizar um pixel realmente no interior de uma haste no renderer nativo e conferir que continua preto em `2^8`, `2^12`, `2^20`, `2^40` e `2^1200`, mantendo o registro canônico idêntico.
- Fontes com tamanho canônico muito pequeno ou grande, compensado pelo expoente de escala, permanecem visíveis mesmo quando o tamanho na tela é normal.
- Texto com acentos, múltiplas linhas, alinhamento central e rotação permanece ancorado.
- A borda curva de `O` mantém interior e exterior distintos a `2^1200`; seu vazio interno não se transforma em uma caixa preenchida.
- Redimensionar texto com o mouse em profundidade global 1200, aproximar mais e recarregar conserva a fonte redimensionada e o pixel da haste.
- Testes unitários de baseline, curvas, vazios/orientação dos contornos, orçamento de trabalho e clipping de glifos a 20.000 níveis.
- O smoke do build otimizado importa um texto normal e usa eventos reais de roda até `2^16`; o pixel continua preto. Não usa a API de diagnóstico.

Limites restantes: fontes personalizadas sem arquivo local, emojis fornecidos apenas pelo sistema, diferenças pequenas de hinting/antialiasing e orçamento explícito de subdivisão para contornos patológicos. O app avisa quando não pode preparar os glifos; não altera ou exclui o texto canônico.

## Problemas encontrados e corrigidos

- **Mutabilidade do SDK:** comparar um objeto retornado pelo editor com sua própria referência escondia alterações durante drag. Baselines e objetos canônicos passaram a ser cópias independentes.
- **Callbacks assíncronos:** atualizações de projeções anteriores podiam chegar depois de um novo rebase. Gerações de projeção filtram callbacks antigos sem bloquear elementos recém-colados com metadados de outra escala.
- **Índices de ordenação:** índices nativos iguais em escalas diferentes eram “reparados” pelo Excalidraw, virando falsas edições. O documento agora mantém z-order próprio; índices do SDK são locais à projeção.
- **Assets assíncronos:** um SVG exportado antes da chegada de uma imagem ficava em cache vazio. O cache considera os arquivos e dependências de texto vinculado.
- **Bounds de linhas:** assumir dimensões positivas a partir da origem descartava linhas desenhadas da direita para a esquerda. Bounds consideram os pontos reais.
- **Retenção do Store:** a biblioteca mantém tombstones de elementos virtualizados. Há reset controlado em estado ocioso depois de um volume grande de IDs visitados, sem apagar o modelo/histórico externo.

## Conclusão da hipótese

**A API pública sozinha, com rescaling de todos os elementos, não oferece fidelidade integral.** A implementação usa o SDK como editor local, mas não como proprietário do documento ou renderizador estático global. A renderização nativa em SVG e a aritmética exata contornam os principais problemas sem modificar a distribuição do Excalidraw.

Isso valida um caminho funcional para desenho multiescala e apresentações, **não** a hipótese de compatibilidade perfeita com todas as operações em qualquer distância de escala. Curvas/imagens gigantes, glifos sem fonte local, bindings de profundidades muito distantes, gestos touchscreen e colaboração continuam explicitamente fora da cobertura garantida. Consulte [README.md](../README.md#limites-conhecidos--importantes).

## Artefatos

- Relatório Playwright: `playwright-report/index.html` (gerado por cada execução).
- Traces e screenshots de falhas: `test-results/`.
- Screenshots do smoke de produção: `.local/production-overview.png` e `.local/production-depth1200.png`.
- Log da verificação inicial: `.local/check.log`.
- Log da verificação com a correção de fontes: `.local/check-fonts.log`.
- Screenshot de pixels do texto extremo em produção: `.local/production-vector-font.png`.

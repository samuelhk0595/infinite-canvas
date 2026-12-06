# Revisão de carga e desempenho — v0.2.0

## Método e escopo

Comparação entre **`v0.1.0` (`fecc7b0`)** e **`92e21e3`**, em 2026-12-05. A tag aprovada não foi alterada. Os seis relatórios completos estão em [PERFORMANCE-RESULTS.json](PERFORMANCE-RESULTS.json).

- Node 22.22.3, Windows x64, Chrome instalado/headless, Playwright 1.65.2; versão exata do navegador no JSON.
- Mesmo script, fixtures determinísticas e viewport **1440 × 1000**, servidores Vite separados, contextos de navegador novos por cenário.
- **Três pares de execuções sequenciais**, sem rodar testes de carga em paralelo. Resultados abaixo são a mediana das três estatísticas de cada execução. O p95 é a mediana dos três p95, não um percentil calculado sobre amostras reunidas.
- `sync`: duração síncrona do comando de zoom. `frame`: comando até dois `requestAnimationFrame`; inclui trabalho do React/renderização e espera de vsync. **Não é FPS de produção**, nem mede apenas o renderer.
- Heap: JS retido após GC solicitado via CDP. **Não inclui** toda a memória de imagens decodificadas, DOM, Canvas, processos nativos ou GPU.
- A comparação canônica deve permanecer idêntica. A versão nova também exige pixels de tinta/cor corretos nas screenshots, sem alertas nem erros de página. Presença de nós no DOM não basta.
- Fixtures mistas: 100 elementos geometricamente visíveis, aproximadamente metade imagens compartilhadas e metade retângulos; demais elementos distantes. Textos usam `H` repetido, com uma pequena região ampliada dentro da viewport. Imagens sintéticas são 128 × 128, com ruído determinístico e um marcador de cor para verificação.

## Resultados

Valores **antes → depois**; tempos em ms e heap em MiB.

| Cenário | Zoom síncrono, mediana | Até 2 RAF, mediana | Até 2 RAF, p95 | Heap JS |
| --- | ---: | ---: | ---: | ---: |
| 100 registros mistos | 2,5 → 2,0 | 18,0 → 17,8 | 45,2 → 39,5 | 16,04 → 11,49 |
| 1.000 registros mistos | 7,3 → 2,7 | 24,9 → 18,0 | 57,2 → 48,1 | 16,62 → 12,69 |
| 5.000 registros mistos | 27,2 → 6,4 | 54,8 → 23,6 | 80,3 → 60,8 | 19,19 → 18,27 |
| 20.000 registros mistos | 97,9 → 18,8 | 159,9 → 46,1 | 187,5 → 120,3 | 28,13 → 38,87 |
| 200 imagens compartilhadas | 4,5 → 3,3 | 28,9 → 26,0 | 70,0 → 68,5 | 16,67 → 12,93 |
| 64 imagens distintas | 1,9 → 1,5 | 15,3 → 15,6 | 27,5 → 30,3 | 15,49 → 10,72 |
| Texto, 500 caracteres, `2^40` | 0,1 → 0,2 | 24,7 → 15,3 | 30,0 → 21,7 | 17,78 → 15,24 |
| Texto, 5.000 caracteres, `2^40` | 0,1 → 0,2 | 221,0 → 15,2 | 240,8 → 16,1 | 37,45 → 37,05 |
| Texto, 5.000 caracteres, `2^1200` | 0,2 → 0,2 | 411,1 → 15,4 | 431,4 → 17,2 | 37,44 → 37,00 |
| Imagem, `2^12` | 0,2 → 0,2 | 15,4 → 15,3 | 16,9 → 16,2 | 14,21 → 9,17 |
| Imagem, `2^16` | 0,2 → 0,2 | 15,5 → 15,3 | 18,8 → 16,9 | 14,23 → 9,17 |
| Imagem, `2^1200` † | 0,2 → 0,2 | 15,4 → 15,5 | 16,2 → 20,9 | 14,25 → 9,13 |
| Imagem, `2^20000` † | 0,2 → 0,2 | 15,3 → 15,3 | 16,6 → 16,5 | 14,22 → 9,11 |
| Borda arredondada, `2^20000` † | 0,2 → 0,2 | 15,1 → 15,5 | 16,2 → 19,6 | 14,25 → 9,13 |

† A versão antiga **não pintava o pixel da imagem** nesses três cenários; a nova pinta. Os tempos antigos não representam desempenho equivalente: não se considera a falta de conteúdo uma otimização. Todos os demais cenários passaram na verificação de tinta em ambas as versões.

Outros resultados:

- Texto de 5.000 caracteres: tarefas longas durante 24 etapas caíram de **24 para 0**. A `2^1200`, de **16 para 0** em 16 etapas. O layout completo continua ocupando memória: a redução de heap é pequena.
- 200 imagens compartilhadas: conteúdo dos atributos `href` na camada de mundo caiu de **11.812.400 para 12.600 bytes**; nós dessa camada, de **1.600 para 1.000**. Isso mede atributos/nós, não tráfego de rede nem memória total. URLs de objeto evitam repetir o mesmo data URL no SVG de cada instância.
- Grafo sintético adversarial de dependências, 1.000 registros, sem atualização do SDK: mediana de projeção na ordem desfavorável **186,1 → 6,9 ms**; ordem favorável **7,4 → 5,9 ms**. Todos os 1.000 registros continuaram carregados. É um teste do algoritmo de fechamento, não uma cena típica de setas editáveis.

## O que mudou

1. **Projeção única por navegação.** O resultado validado é reutilizado; antes era construído duas vezes. Baselines continuam separados dos objetos mutáveis do SDK.
2. **Fechamento de dependências por fila.** Elimina a repetição de varreduras da cena para cadeias longas. Mantém a política anterior: grupos das sementes visíveis, sem expansão indiscriminada dos grupos encontrados por dependências.
3. **Caches de dados imutáveis.** Bounds nativos/globais, projeções de bounds, comprimentos binários e assinaturas de baseline; clonagem incremental e cursores em vez de `shift()` repetido.
4. **Hierarquia de bounds dos glifos.** Glifos inteiramente fora da vista são descartados antes de subdividir curvas; contornos internos dos glifos visíveis continuam presentes. Preparação de outlines apenas perto do limiar de uso.
5. **Caches assíncronos ponderados.** Deduplicação de pedidos, concorrência limitada, LRU de resultados concluídos e remoção de falhas para permitir nova tentativa. Não existe uma promessa de memória global limitada para todas as filas/entradas.
6. **Pipeline próprio de imagens.** Recursos decodificados/URLs compartilhados; SVG no tamanho ordinário; recorte exato de cobertura e `drawImage` de uma pequena região-fonte em Canvas limitado à viewport. Transformações muito anisotrópicas usam o interpolador bilinear por software. Quando toda a viewport varia menos de `1/1024` pixel-fonte, usa-se um polígono com a cor realmente amostrada, sem alocar um Canvas por imagem.
7. **Cantos arredondados.** Arcos circulares racionais, com cancelamento exato antes da conversão; em escala extrema, aproximação local por semiplanos com erro geométrico limitado. Evita milhares de subdivisões para a mesma borda visível, mantendo o ponto racional 3–4–5 a 20.000 níveis.
8. **Persistência incremental de assets.** Metadados e imagens ficam separados em uma transação IndexedDB. Movimentos de câmera não reescrevem payloads idênticos; um token de propriedade impede corrupção por colisões de IDs entre abas.

## Regressões, custos e limites que permanecem

- **Memória nos 20.000 registros:** heap mediano subiu de **28,13 para 38,87 MiB**, aproximadamente 38%, em troca da reutilização de cálculos. Não houve redução universal de memória.
- **64 imagens distintas:** mediana e p95 de frame ficaram um pouco piores. Não há evidência de ganho de latência nesse cenário. Também há caudas e pequenas variações regressivas em outros cenários; tempos submilissegundo não devem ser superinterpretados.
- Uma versão intermediária fazia toda a interpolação de imagem em JavaScript: `image-depth-12` piorou de aproximadamente **15 para 44 ms**. Esse resultado levou ao caminho limitado de `drawImage`; as execuções finais retornaram a aproximadamente 15 ms, com os pixels verificados. O fallback por software ainda tem custo proporcional à área pintada.
- A varredura de documentos continua **O(N)**; não foi implantado índice espacial. Aos 20.000 registros, o frame mediano ainda foi 46,1 ms e o p95 120,3 ms. Não há garantia de 60 FPS em cenas grandes.
- O SDK ainda realiza trabalho de renderização estática, embora seu canvas seja invisível. Seleção, ferramentas e texto em edição continuam nativos. Há duplicação de trabalho e retenções internas fora dos caches do Atlas.
- Os limites próprios de imagens são **estimativas locais**, não um teto de RSS/GPU: até 16.777.216 pixels por imagem, 256 MiB estimados para recursos ativos decodificados/blobs, 32 MiB/64 entradas ociosas e 64 MiB de superfícies de viewport retidas. Buffers transitórios, decodificadores, caches do SDK/navegador e GPU ficam fora dessa conta. Não é uma sandbox para imagens hostis.
- A carga de imagens utiliza muitos arquivos pequenos e instâncias compartilhadas; **não** demonstra que dezenas de fotografias de 16 megapixels cabem no navegador. SVGs importados como imagem são amostrados como raster em zoom extremo; animação e recursos externos não têm fidelidade garantida.
- O soak de 80 substituições e o teste de 20 imagens sobrepostas verificam retenção, liberação e retomada após falta de capacidade. Não equivalem a uma prova de ausência de vazamentos em sessões de dias.

## Reproduzir

Com `npm run dev` ativo e Chrome instalado:

```bash
npm run bench:load
npm run bench:load -- --quick --output=.local/quick.json
npm run bench:load -- --case=image-depth-12 --output=.local/image.json
```

`bench:load` ativa `--verify` e falha se o conteúdo esperado desaparecer, o modelo mudar, surgir alerta ou ocorrer erro de página. Para comparar com um servidor da tag antiga, execute **o mesmo script atual** contra esse servidor:

```bash
ATLAS_URL=http://127.0.0.1:5174 node scripts/bench-load.mjs --output=.local/baseline.json
```

A baseline omite `--verify` porque sua falha visual em imagens extremas é justamente um dos resultados registrados. Em PowerShell, configure `$env:ATLAS_URL` antes do comando. Não execute as duas cargas simultaneamente. A reprodução usa fixtures sintéticas em contextos temporários e não acessa seus desenhos do perfil normal.

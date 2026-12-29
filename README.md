# HydroFlow

Simulador visual de **reservatórios, tubos e bombas**. O usuário monta um sistema hidráulico estilo Lego (drag-and-drop) e simula o comportamento físico **simplificado** do líquido entre as peças.

> Escopo explícito: simulação simplificada (**Torricelli + continuidade de volume**), **não** [CFD (Fluidodinâmica Computacional)](https://pt.wikipedia.org/wiki/Fluidodin%C3%A2mica_computacional)/[Navier-Stokes](https://pt.wikipedia.org/wiki/Equa%C3%A7%C3%B5es_de_Navier-Stokes). Ver [Fora de escopo](#fora-de-escopo).

**🔗 Demo ao vivo:** <https://deeppink-dog-866880.hostingersite.com/hydroflow/>

## Stack

| Camada | Tecnologia |
| --- | --- |
| UI / canvas | React + TypeScript, [react-konva](https://konvajs.org/docs/react/) |
| Motor de simulação | TypeScript puro, desacoplado de React (testável isolado) |
| Testes | [Vitest](https://vitest.dev) + React Testing Library |
| Qualidade | ESLint + TypeScript `strict` |
| Persistência | export/import manual de `.json` + autosave local (sem backend) |

## Como rodar

```bash
npm install
npm run dev        # ambiente de desenvolvimento (Vite)
npm test           # testes unitários + integração (Vitest)
npm run lint       # ESLint (0 warnings)
npm run typecheck  # tsc --noEmit
npm run build      # build de produção
```

A aplicação abre com um projeto de exemplo: três reservatórios cilíndricos empilhados. Uma **concessionária** (fonte senoidal) enche o inferior passando por um **registro de hidrômetro** e uma boia; uma **bomba em revezamento** (com altura nominal de recalque) puxa do inferior e recalca — por uma junção divisora — para o superior (e, com o registro aberto, também para o meio); do superior e do meio a água escoa por gravidade, por uma junção de união e um **registro de consumo**, até um ponto de **consumo com demanda diária** (2 picos num dia real de 86.400 s). Cada tanque tem um **ladrão** de transbordo e um **dreno de limpeza** (registro fechado). Dois **quadros de comandos** centralizam o controle: um comanda a Bomba Recalque (auto: nível-baixo do superior **E** origem-com-água pela boia reversa do inferior — proteção contra rodar a seco — com revezamento) e outro a **Bomba Incêndio** do sistema secundário (bomba + hidrantes) alimentado pelo reservatório do meio. Clique em **▶ Executar** para validar o grafo e entrar em modo de simulação; depois **▶ Play**.

**Interação no editor:** clique numa peça para selecioná-la (e editar/renomear no inspetor); **arraste do ponto ciano (saída)** de uma peça até outra para criar uma conexão — conexões nunca são criadas por acaso. Clique numa linha para selecioná-la e apague com **Delete** (ou no botão flutuante). O canvas tem **pan** (arrastar o fundo) e **zoom** (roda do mouse / pinça / botões `+`/`−`).

**Recursos da interface:**

- **Log de eventos** (📋) — histórico com acionamento de bomba, disparos de sensores e alertas (ladrão/transbordo, déficit, rodando a seco);
- **⚙ Opções** — menu com **idioma** (Português/Inglês), **unidades** (volume/comprimento), **tema** claro/escuro, **formato do tempo** na simulação (segundos / horário 24 h / ambos), a **física opcional** (perda de carga por atrito), a **velocidade de referência** do alerta de dimensionamento (padrão 3 m/s) e a ação **Normalizar IDs pelos nomes**;
- **Normalizar IDs** (⚙ Opções › Projeto) — o `id` da peça é uma chave estável, **desacoplada** do rótulo (renomear não muda o id). Sob demanda, esta ação reescreve todos os ids como **slug fiel ao rótulo** (minúsculo, sem acento/espaço), **renumera as conexões** em sequência (`c_1…c_N`) e atualiza as referências — é **desfazível** e exige **nomes únicos** (o menu avisa e bloqueia enquanto houver rótulos repetidos);
- **Ajuda** — botão na barra (só na edição, no desktop) que abre um modal com como usar, interface/conexões, peças e regras, a física simplificada (fórmulas + constantes), as opções e os dados técnicos/persistência;
- **Idiomas (i18n)** — interface em **Português** (padrão) e **Inglês**, com detecção automática do navegador e troca manual em ⚙ Opções (a escolha é lembrada). As leis de física e os rótulos do projeto exemplo seguem em Português;
- **Desfazer/refazer** (`Ctrl+Z` / `Ctrl+Shift+Z` e botões ↶/↷) e **duplicar peça** (`Ctrl+D` / ⧉ no inspetor);
- **Autosave local** (localStorage) — preserva o trabalho entre recarregamentos; **♻ Restaurar exemplo** volta ao projeto de demonstração e limpa o autosave;
- **Ajudas de edição** — **snap à grade** ao arrastar, **tooltip** ao passar o cursor sobre uma peça e **minimapa** (aparece só em diagramas grandes);
- **Legenda** (formas/cores das peças) e **sparkline** de histórico do nível no inspetor do reservatório;
- **Tema** — escuro (padrão) ou claro, alternável em **⚙ Opções › Exibição**;
- **Relógio** — na simulação, além do contador em segundos, um **horário 24 h** (`HH:MM:SS`) que dá a volta a cada dia; o que aparece é configurável em ⚙ Opções (segundos / horário / ambos);
- **Imprimir** (🖨) — enquadra todo o diagrama, aplica fundo branco com rótulos escuros e envia para impressão, restaurando a vista ao terminar;
- **Mobile** — em telas pequenas a interface fica em modo **ver e simular** (a edição de grafo permanece exclusiva do desktop): as ações secundárias (⚙ Opções, Legenda, Novo, Imprimir, Salvar, Carregar) recolhem sob um botão **⋯**; o status edição/execução, desfazer/refazer, "voltar à edição" e a Ajuda ficam ocultos; e os botões de velocidade viram um **seletor** compacto.

## Arquitetura

```
src/
├── domain/         # modelo de domínio e schema
│   ├── types.ts        # todas as interfaces (ProjetoSimulacao, Peca, Conexao…)
│   ├── schema.ts       # validação e versionamento de .json (robusto a lixo)
│   ├── factory.ts      # fábricas de peças/projeto com defaults
│   ├── unidades.ts     # conversões de unidade (m³/L, m/cm…)
│   ├── tubosCatalogo.ts # catálogo de bitolas comerciais (DN → diâmetro)
│   ├── geradorVazao.ts  # perfis de vazão no tempo (valorNoTempo)
│   ├── normalizarIds.ts # slug de ids pelos rótulos + renumeração de conexões
│   └── exemplo.ts      # projeto de demonstração
├── engine/         # motor de simulação (puro, sem UI)
│   ├── geometria.ts       # relação nível↔volume (seção constante)
│   ├── hidraulica.ts      # leis de vazão (Torricelli / Hazen-Williams / bomba)
│   ├── grafo.ts           # índice de grafo e travessias (camada estrutural)
│   ├── vazaoPecas.ts      # vazão por peça (tubo/bomba/fonte/consumo)
│   ├── arbitragem.ts      # sensores/boias e arbitragem de bombas
│   ├── simulador.ts       # tick(): orquestra o passo e atualiza o estado
│   ├── redeJuncoes.ts     # solver da rede de junções (divide/soma, conserva massa)
│   └── validacaoGrafo.ts  # validação de grafo (seção 5)
├── state/          # reducer central (modos edição/execução)
│   └── store.ts
├── i18n/           # traduções (react-i18next): pt.ts, en.ts + init
├── persistence/    # export/import .json + autosave
│   ├── arquivo.ts      # export/import manual .json
│   └── autosave.ts     # persistência automática em localStorage
└── ui/             # componentes React + konva
    ├── App.tsx, Toolbar.tsx, Palette.tsx, Canvas.tsx, PecaView.tsx, Inspector.tsx
    ├── Opcoes.tsx, Legenda.tsx, Ajuda.tsx, Sparkline.tsx  # opções, legenda, ajuda, sparkline
    ├── pecaGeom.ts # geometria das peças + snap à grade (GRADE)
    ├── inspector/  # formulários por tipo (forms.tsx) + campos compartilhados
    └── useSimulationLoop.ts
```

O motor não depende de React nem do DOM: `tick(projeto)` recebe um `ProjetoSimulacao` e devolve o próximo estado. Isso permite testá-lo de forma determinística (nenhum uso de `Date.now()`/`Math.random()` no motor).

## Schema (`ProjetoSimulacao`)

Versão atual do schema: **`1.0.0`** (constante `SCHEMA_VERSION`). O carregamento compara o componente **MAJOR** do semver: MAJOR igual é compatível (MINOR diferente apenas emite aviso); MAJOR diferente/ausente/desconhecido é recusado.

```ts
interface ProjetoSimulacao {
  nome: string;
  versao: string;                       // versionamento de schema
  unidades: { volume: 'litros' | 'm3'; comprimento: 'cm' | 'm' };
  configuracaoSimulacao: {              // passo (s), gravidade e física opcional
    dt: number; g: number;
    atrito?: boolean;                   // liga a perda de carga (Hazen-Williams)
    velocidadeRef?: number;             // m/s do alerta de dimensionamento (padrão 3)
  };
  pecas: Peca[];
  conexoes: Conexao[];
}

interface Peca {
  id: string;                           // chave estável, separada do rótulo
  tipo: 'reservatorio' | 'tubo' | 'bomba' | 'fonte' | 'consumo' | 'sensor' | 'juncao' | 'quadro';
  rotulo?: string;                      // nome amigável exibido (editável); default = id
  x: number; y: number;                 // posição no canvas
  rotacao?: number;                     // tubo/bomba
  portas?: string[];                    // ex.: ['topo', 'base']
  props: PropsPorTipo;                  // ver abaixo
}

interface Conexao {
  id: string;
  origem: string;  origemPorta?: string;
  destino: string; destinoPorta?: string;
  vazaoAlocada?: number;                // obrigatório: fonte com múltiplos destinos
}

interface NivelControle {
  nivelMinimo?: number;
  nivelMaximo?: number;
  histerese?: boolean;                  // só sensor eletrônico
  delay?: number;                       // só sensor eletrônico (s)
  reversa?: boolean;                    // sensor: liga no máximo, desliga no mínimo
  aberta?: boolean;                     // boia de tubo: estado (mutável na execução)
}
```

### Props por tipo de peça

| Tipo | Campos |
| --- | --- |
| `reservatorio` | `formato` (`cilindro`\|`retangular`), `raio?`/`largura?`/`comprimento?`, `alturaMaxima`, `cotaBase`, `nivel?` |
| `tubo` | `diametro` (**mm**, interno — usado no cálculo de vazão), `bitola?` (DN pré-configurado do catálogo; grava o diâmetro interno tabelado), `checkValve?`, `registro?: {aberto}`, `boia?: NivelControle`, `ladrao?: {nivel}` (dreno de transbordo), `alturaEntrada?`/`alturaSaida?` (altura da conexão em cada ponta, relativa à base; default 0), `comprimento?` (m; usado só com atrito, default 1), `coefC?` (coeficiente C de Hazen-Williams; default 140) |
| `bomba` | `vazaoNominal`, `alturaNominal?`, `vazaoMaxima?` (teto da bomba, somadas as saídas; no catálogo, o fim da faixa), `retencao?` (válvula de retenção na linha: parada, não deixa a água voltar) (altura de recalque; deriva a curva — a altura reduz a vazão), `curva?: {k}` (curva explícita; legado), `modeloBomba?` (preset do catálogo `bombasCatalogo.ts` — preenche vazão/altura/NPSH), `npshRequerido?` (m; liga o alerta de cavitação — usa a `cota` da bomba na carga de sucção), `sensores: string[]`, `modoControle?` (`auto`\|`ligado`\|`desligado`), `ligada?`, `revezamento?` (dupla alternada: metades "1"/"2" que se revezam a cada acionamento) |
| `fonte` | `gerador: Gerador` (perfil de vazão de abastecimento no tempo), `boia?: NivelControle` |
| `consumo` | `gerador: Gerador` (perfil de demanda no tempo), `aberto?` — ponto de saída/demanda; retira água e descarta |
| `sensor` | `NivelControle & { bombasAlvo: string[], ativo?: boolean }` — controla **uma ou mais** bombas; `reversa` inverte a lógica (liga no máximo, desliga no mínimo); `ativo` (ausente = true) habilita/desabilita o sensor em operação |
| `juncao` | `diametro?`/`bitola?` (mm; **estrangula** o fluxo pela junção como um orifício: dá a velocidade de saída, e o atrito segue o de cada tubo — reusa o catálogo de bitolas dos tubos). Nó sem volume que **divide/soma** a vazão por gravidade, conservando massa |
| `alivio` | `pressaoAbertura` (kPa; setpoint de abertura), `diametro?` (mm; orifício de descarga, default 25) — válvula de alívio: descarrega ao ambiente quando a pressão local (coluna acima da `cota` da válvula) passa do setpoint; autolimitante |
| `quadro` | `canais: {bomba, modo, sensores?, operadores?, revezamento?, unidade?}[]`, `sensores?: string[]` (boias-membro), `logica?` (`E`\|`OU`) — quadro de comandos (MCC): por bomba, `modo` (`auto`\|`manual`\|`desligado`); no `auto`, a **sequência ordenada** de `sensores` avaliada de cima para baixo, com `operadores` (E/OU por gap, tamanho = nº de sensores − 1; `logica` é o padrão), e o `revezamento`/`unidade` da bomba dupla. Avaliação é expressão pura (sem precedência de `desligar`). Liga por id (sem conexão física). Uma bomba/sensor regidos por um quadro perdem o controle direto |

- `Gerador` = perfil de vazão no tempo (Fonte/Consumo): `perfil` + parâmetros do perfil. Perfis: `fixo` (`vazao`); **periódicos** `trapezoidal` (`min`/`max`/`periodo` + frações `subida`/`alto`/`descida`/`baixo` — presets: quadrada, retangular, triangular, dente de serra ↑/↓, trapézio) e `senoidal` (`min`/`max`/`periodo`); **transientes/eventos** `degrau` (`v0`/`v1`/`instante`/`rampa`), `pulso` (`base`/`amplitude`/`inicio`/`largura`), `exponencial` (`base`/`alvo`/`tau`/`sentido`), `diaria` (2 picos num dia real de 86.400 s: `base` + `pm*`/`pn*` com hora/valor/subida/patamar/descida), `escalonada` (`min`/`max`/`periodo`/`degraus`), `amortecida` (`base`/`amplitude`/`periodo`/`tau`) e `aleatoria` (`min`/`max`/`semente`/`granularidade` — PRNG semeado, reproduzível). A função pura `valorNoTempo(gerador, t)` é determinística e clampa em ≥ 0.

- `cotaBase` é a elevação física da base do reservatório — permite **empilhamento** e entra no cálculo de carga hidráulica.

## Física (motor de simulação)

As leis de vazão ficam em `src/engine/hidraulica.ts`; a rede que bifurca/une em junções em `redeJuncoes.ts`; a vazão por peça em `vazaoPecas.ts`; e o `simulador.ts` orquestra o passo. A vazão é a do início do passo; para um passo grande não passar do equilíbrio, o volume que um fluxo por gravidade move num passo é limitado ao que esgota a sua carga (as superfícies de dois tanques se encontram, ou a origem desce até a saída) e à água acima do bocal da origem. Na rede de junções, a troca entre tanques não passa num passo do nível comum deles (a média das superfícies ponderada pelas áreas), e quem cede não desce abaixo do seu bocal; fonte, bomba, consumo e ponta solta ficam fora desse nível comum. Os bocais altos valem dos dois lados: abaixo do bocal de sucção a bomba fica a seco, e o bocal de recalque (ou o de entrada num tanque, na rede) entra na carga a vencer. As raízes das leis com atrito (sem forma fechada) usam Newton salvaguardado (converge em ~5–8 iterações — o caminho quente do modo atrito).

- **[Vazão](https://pt.wikipedia.org/wiki/Vaz%C3%A3o) por gravidade (tubo)** — [Torricelli](https://pt.wikipedia.org/wiki/Teorema_de_Torricelli):
  `v = √(2·g·Δh)`, `A = π·(diametro/2)²`, `Q = A·v`.
- **[Perda de carga](https://pt.wikipedia.org/wiki/Perda_de_carga) por atrito** (opcional, `configuracaoSimulacao.atrito`) — dois modelos (⚙ Opções): **[Hazen-Williams](https://pt.wikipedia.org/wiki/Hidr%C3%A1ulica_aplicada_a_tubula%C3%A7%C3%B5es)** `hf = 10,67·L·Q^1,85 / (C^1,85·D^4,87)` (coeficiente C) ou **[Darcy-Weisbach](https://pt.wikipedia.org/wiki/Equa%C3%A7%C3%A3o_de_Darcy-Weisbach)** `hf = f·(L/D)·v²/2g` com `f` por **Swamee-Jain** (rugosidade ε + Reynolds, ε/f dependem da viscosidade `μ(T)`). O **material** do tubo preenche C e ε (PVC, aço, ferro fundido, concreto…). Desligado por padrão (Torricelli puro).
- **[Número de Reynolds](https://pt.wikipedia.org/wiki/N%C3%BAmero_de_Reynolds)** — `Re = ρ·v·D/μ` (readout no inspetor do tubo durante a execução): regime laminar (Re < 2000) ou turbulento (Re > 4000). A viscosidade `μ` da água depende da **temperatura da água** (⚙ Opções, padrão 20 °C, exibível em °C/°F/K). Só exibição — não altera a vazão.
- **[Golpe de aríete](https://pt.wikipedia.org/wiki/Golpe_de_ar%C3%ADete) (alerta)** — sobrepressão de **[Joukowsky](https://pt.wikipedia.org/wiki/Nikolai_Jukovski)** numa parada súbita: `ΔP = ρ·a·v`, somada à pressão estática da linha (a maior carga entre os reservatórios das pontas, acima da cota do tubo) — um tubo baixo sob muita coluna chega mais perto do teto. A celeridade `a` depende do **material** do tubo: `~500 m/s` no **PVC/plástico** (elástico, amortece) e `~1000–1300 m/s` em metal/concreto (rígidos). O Joukowsky cheio só vale para fechamento **instantâneo** — na prática só o **desarme de bomba** é abrupto; registros (manuais) e boias (flutuador) fecham devagar e a gravidade cessa gradual, então esses tubos têm o surto **atenuado** (fator `ATENUACAO_GOLPE_LENTO`). O tubo fica **vermelho** quando a sobrepressão efetiva passaria do teto de pressão (⚙ Opções, padrão ≈ PN10 = 1000 kPa, ou a `pressaoNominal` do tubo); o log registra o **risco** e o **instante da parada brusca**. Alerta — o motor é quase-estático, não simula a onda.
- **[NPSH](https://pt.wikipedia.org/wiki/NPSH) / cavitação (alerta)** — o NPSH disponível na sucção `NPSH_disp = (P_atm − P_vapor)/(ρ·g) + carga_sucção` (carga de sucção = `cota + nivel` da fonte − `cota` da bomba − perdas por atrito na sucção) precisa superar o `npshRequerido` da bomba (dado de catálogo). Abaixo disso a pressão na entrada cai à **[pressão de vapor](https://pt.wikipedia.org/wiki/Press%C3%A3o_de_vapor)** da água (por **Tetens**, cresce com a temperatura) e ela "ferve": a bomba fica **âmbar** e o log registra o risco. Informe o `npshRequerido` no inspetor da bomba para ligar o alerta (em branco = sem checagem).
- **[Sifão](https://pt.wikipedia.org/wiki/Sif%C3%A3o) / ponto alto (alerta)** — numa junção, `pressão = carga − cota`; numa junção de passagem, a carga de onde a água vem menos o atrito até ela, a carga de velocidade e a cota (Bernoulli). A carga resolvida é a piezométrica (já embute a elevação), então a `cota` da junção não muda a vazão enquanto a coluna se sustenta (sifão escorvado). Abaixo de zero a junção está acima da linha piezométrica (**subpressão**, risco de bolsa de ar): fica **âmbar-escuro** e o log registra. Se a subpressão passa de `(P_atm − P_vapor)/(ρ·g)` (~10 m a 20 °C), a coluna **rompe**: a junção fica **cinza** e deixa de conduzir, e a rede é resolvida sem ela.
- **[Válvula de alívio](https://pt.wikipedia.org/wiki/V%C3%A1lvula_de_al%C3%ADvio)** — peça de proteção ligada a jusante de um reservatório: abre e descarrega ao ambiente quando a pressão local (coluna acima da `cota` da válvula) passa do setpoint `pressaoAbertura`. Descarga por **Torricelli pelo orifício** sobre o excedente de carga acima do setpoint (autolimitante: drena a origem até a pressão voltar ao setpoint). Fica **vermelha** e registra no log ao abrir.
- **[Carga hidráulica](https://en.wikipedia.org/wiki/Hydraulic_head)** — `Δh = (cota + nivel)origem − (cota + nivel)destino` (sempre a carga total; **nunca** só o nível bruto). É o princípio dos **[vasos comunicantes](https://pt.wikipedia.org/wiki/Vasos_comunicantes)**: reservatórios ligados por baixo tendem a igualar a **superfície** (não o volume), escoando enquanto houver diferença de carga.
- **[Pressão na base](https://pt.wikipedia.org/wiki/Press%C3%A3o_hidrost%C3%A1tica) ([Teorema de Stevin](https://pt.wikipedia.org/wiki/Simon_Stevin))** — `P = ρ·g·h` (readout no inspetor do reservatório, na unidade de pressão escolhida em ⚙ Opções: kPa, m.c.a. ou psi). Só exibição — não entra no cálculo de vazão.
- **[Bomba](https://pt.wikipedia.org/wiki/Bomba_centr%C3%ADfuga)** — `Q = vazaoNominal` (ideal) ou uma **curva linear** `Q = Q₀ − k·Δh_lift`. Com **altura nominal** e **altura de fechamento** (shut-off), a reta passa pelo ponto nominal (`vazaoNominal` @ `alturaNominal`) e zera na altura de fechamento — o ponto nominal fica no meio da curva, como num datasheet; os modelos do catálogo tiram a altura de fechamento da reta dos extremos da sua faixa de operação. Só com a altura nominal vale a curva antiga (`Q = vazaoNominal·(1 − Δh_lift / alturaNominal)`: entrega a nominal a 0 m, zera na altura nominal). Um `curva.k` explícito (`Q = vazaoNominal − k·Δh_lift`) é mantido por compatibilidade. Sentido **forçado** pela conexão; `Q ≥ 0`. Com o **atrito** ligado, a vazão é o **ponto de operação** (curva da bomba ∩ curva do sistema): resolve `Q = vazaoNominal − k·(Δh_lift + hf_sucção(Q) + hf_recalque(Q))` — os canos de sucção e de recalque mais restritivos reduzem a entrega (vale também quando a bomba descarrega numa junção, acoplada à rede). Com **múltiplas saídas**, cada uma recebe a fração da mesma curva (pela `vazaoAlocada`, senão igualmente) — a altura de fechamento é a mesma em toda saída. Numa **junção**, a bomba vence a carga resolvida do nó. Se a bomba tem **várias saídas** e alguma entra numa rede de junções, o recalque vira um nó da rede (um barrilete): uma curva só, e cada saída leva o que a hidráulica dela permite. **Parada** dentro da rede, a bomba é um ponto do trecho, com a mesma resistência e a mesma retenção de fora dela. A bomba pode empurrar direto para um **consumo**: entrega `min(vazão da bomba, demanda do consumo)` — se a demanda for maior que a vazão nominal, a bomba não acompanha e um **alerta de déficit** é emitido; se a demanda for zero, a bomba não liga por ali. **Parada**, a bomba conduz por gravidade como um caminho só entre os reservatórios, com a resistência da própria passagem (a curva sem a altura de fechamento: perde `Q/k` metros); se o recalque estiver mais alto e o bocal de recalque submerso, a água volta por ela (o rotor gira ao contrário), a menos que a bomba tenha `retencao` (válvula de retenção). Os tubos não guardam volume, então a água do próprio tubo de recalque, que voltaria até esvaziá-lo, não aparece.
- **Fonte** — vazão fixa constante, externa ao grafo; múltiplos destinos usam `vazaoAlocada`.
- **Consumo** — ponto de saída/demanda: retira `vazaoDemanda` do reservatório de origem e descarta (externo ao grafo), **limitado pela capacidade dos canos** do caminho em série (velocidade de saída pela menor seção + a perda de cada cano, com o atrito ligado) e pelo volume disponível. A saída está à pressão atmosférica na `cota` do consumo: a carga que empurra é `cota + nível` da origem − `cota` do consumo, e um consumo acima da superfície não recebe nada. Vale o mesmo para a ponta solta de um tubo (descarga ao ambiente), na `cota` do tubo.
- **Tubo ladrão** — dreno de transbordo: só escoa o excedente acima de `ladrao.nivel` (a coluna acima do lábio é a carga; autolimitante).
- **Sifão num tubo** — numa cadeia de tubos, a pressão em cada tubo é a linha de energia (superfície da origem menos as perdas até ele) menos a carga de velocidade e a cota do tubo: abaixo de zero há subpressão, abaixo de −(Patm − Pvapor)/ρg a coluna se rompe e a cadeia para — a mesma regra da junção.
- **Junção** — nó sem volume que **divide/soma** o fluxo por gravidade, conservando massa ([conservação da massa](https://pt.wikipedia.org/wiki/Lei_da_conserva%C3%A7%C3%A3o_da_massa)). Uma sub-rede de gravidade com junções é resolvida como rede de vazão (carga das junções por iteração — método de **[Gauss-Seidel](https://pt.wikipedia.org/wiki/M%C3%A9todo_de_Gauss-Seidel)** — até o fluxo líquido no nó zerar); cada trecho entre nós soma as perdas dos seus canos em série (velocidade de saída pela menor seção), e uma retenção num cano do trecho bloqueia o sentido contra a seta dele. Uma junção com só duas ligações é de **passagem**: não é nó, o trecho a atravessa como um ponto do tubo e só a sua pressão é verificada (sifão) — uma junção no meio de um tubo reto não muda a vazão. Uma bateria de redes (Y, dois nós com uma junção de passagem, uma malha com anel) é conferida contra o **[EPANET](https://github.com/OpenWaterAnalytics/EPANET)** nos testes (`epanet.oracle.test.ts`, Darcy-Weisbach, diferença abaixo de 0,2%). Bifurcação enche os dois ramos; união soma as origens no destino. **Consumo, fonte e bomba** ligados a uma junção entram na rede como **nós de vazão** — assim um consumo puxando de uma união pode forçar o **refluxo** do ramo mais alto para o mais baixo. O consumo retira `min(demanda, vazão do seu tubo sobre a carga do nó acima da cota da saída)` — a saída está à pressão atmosférica, então o tubo e a elevação limitam a entrega, e a telemetria mostra o que foi **entregue**. A fonte respeita a boia e a divisão por saída (`vazaoAlocada`) também quando uma saída entra na rede.

### Unidades

A física roda em **[SI](https://pt.wikipedia.org/wiki/Sistema_Internacional_de_Unidades)** (metros, m³, m³/s) e o **armazenamento também é canônico em SI**: todas as magnitudes do projeto ficam em SI e o campo `unidades` é apenas a **preferência de exibição** — a UI converte SI↔exibição. Assim, **trocar a unidade preserva o valor físico** (não reinterpreta o número). Opções de exibição: comprimento **m/cm**, volume/vazão **L ou m³**, pressão **kPa / m.c.a. / psi**; o **diâmetro de tubo é sempre em milímetros**. Projetos salvos em versões anteriores são migrados automaticamente ao carregar (schema ≥ 1.2.0). O multiplicador de velocidade (1x…120x) permite acompanhar cenários realistas (vazões em L/s enchendo tanques de milhares de litros) em segundos.
- **Overflow** — nível > `alturaMaxima` → excedente se perde (transborda), sem gerar erro nem travar o tick.
- **Rodando a seco** — a bomba não desliga sozinha por nível; se a origem esvaziar com ela ligada, a vazão é 0 (sem fantasma) e um alerta é emitido. A proteção por nível baixo é feita por um **sensor reverso** monitorando a sucção.
- **Controle da bomba** — modo `auto` (segue o sensor), `ligado` ou `desligado`.
- **Quadro de comandos (MCC)** — a peça `quadro` centraliza o controle: por bomba, modo Automático / Manual / Desligado. A associação de **bombas** e de **boias/sensores** é escolhida no inspetor de cada peça (seletor "Quadro"); cada uma pertence a no máximo um quadro e, enquanto regida, seu controle direto (o `modoControle` da bomba, o `bombasAlvo` do sensor) fica inativo. Liga por id, sem conexão física — o quadro **não usa setas**. Recursos do automático:
  - **Sequência ordenada de sensores por bomba**, avaliada **de cima para baixo** (= esquerda→direita), com um **operador E/OU independente entre cada par** (`operadores`) — qualquer combinação sequencial, ex.: «S1 OU S2 E S3» = ((S1 OU S2) E S3). Reordena por **arrastar-e-soltar** ou **▲▼**. A **lógica** global do quadro é o **operador padrão** de novos gaps. A avaliação é **expressão pura**: `desligar` não tem precedência automática (uma boia **reversa** de proteção só corta a bomba atrás de um **E**); sensores em **banda morta** são neutros.
  - Os **ajustes do sensor** (níveis, reverso, histerese, delay) são editados **no quadro** enquanto ele for membro.
  - **Revezamento** de bomba dupla delegado ao quadro: alterna a cada acionamento ou força só a **unidade 1** ou só a **unidade 2**.
  - **Sem sensor**, o automático vira acionamento por **demanda**: liga só quando há consumo (demanda > 0) à jusante na linha.
- **Alerta de dimensionamento** — cada tubo tem uma **vazão máxima recomendada** (área × velocidade de referência, configurável em ⚙ Opções; padrão 3 m/s, a velocidade clássica de projeto). Quando a velocidade real (v = Q/área) passa desse limite, o cano é sinalizado (rosa) e registrado no log — só um aviso; não altera a física.
- **Bomba dupla em revezamento** — uma bomba marcada como `revezamento` alterna entre duas metades ("1"/"2") a cada acionamento (quem rodou por último descansa). É só rodízio de desgaste: hidraulicamente idêntica a uma bomba comum. Puramente visual + registro no log — não muda a física.
- **[Válvula de retenção](https://pt.wikipedia.org/wiki/V%C3%A1lvula_de_reten%C3%A7%C3%A3o) (check valve) / registro / boia** — refluxo bloqueado; registro on/off manual; boia mecânica fecha ao encher o destino.
- **Refluxo sinalizado** — um tubo com fluxo **contrário à sua seta** aparece em **violeta** (as "formigas" marcham no sentido real) e é registrado no log. Serve para deixar evidente um sentido inesperado (ex.: refluxo numa união).
- **Sensor reverso** — inverte a lógica do sensor eletrônico: **liga no nível máximo, desliga no mínimo**. Serve para proteger a sucção (não rodar a seco) ou acionar uma bomba de hidrantes. Uma bomba respeita **todos** os seus sensores em conjunto (normal + reverso) e um sensor pode reger **várias** bombas.

### Ordem de avaliação no `tick()`

1. Sensores e boias avaliam com base no **estado do tick anterior**.
2. Arbitragem de bombas (**desligar > ligar**; entre "ligar" basta um — OR lógico).
3. Cálculo de vazão de cada aresta (rede de junções, bomba, fonte, consumo, tubo).
4. Atualização de volume/nível de cada reservatório.
5. Aplicação de overflow (clipping na `alturaMaxima`).

## Validação de grafo

Executada apenas na transição **edição → execução** (não incrementalmente). Se falhar, permanece em edição e exibe os erros.

**Bloqueia:** nó órfão · aresta sem origem/destino · ciclo bomba→…→origem sem dreno (moto-perpétuo) · fonte com `Σ vazaoAlocada > vazaoFixa`.
**Permite:** fonte com múltiplos destinos · múltiplos sensores por bomba · um sensor regendo várias bombas.

**Avisos de coerência (não bloqueiam):** na edição, um painel âmbar sinaliza incoerências de dimensionamento — o `comprimento` de um tubo **menor que o desnível** entre suas pontas (com atrito ligado) e uma **tomada acima do topo** do reservatório conectado. O inspetor do tubo mostra o **desnível entre as pontas** e oferece **usá-lo como comprimento mínimo**. Só considera pontas de elevação conhecida (reservatório/bomba); junção/ambiente não disparam.

**Comprimento sugerido na conexão:** ao ligar um tubo de modo que as **duas pontas** fiquem com elevação conhecida, se o `comprimento` ainda estiver em branco ele é **preenchido com o desnível** (mínimo coerente). Nunca sobrescreve um valor já informado.

## Modos de operação

- **`edicao`** — grafo mutável (add/remove peça, conexão, mover no canvas).
- **`execucao`** — grafo estruturalmente imutável; a estrutura e o dimensionamento ficam travados. Voltar à edição exige pause/reset.
- **Comandos de operação em execução** — como num supervisório, alguns controles ficam ativos durante a simulação: **registro** (abrir/fechar), **modo da bomba** (auto/ligada/desligada), **modo de cada bomba no quadro**, **saída do consumo** e **habilitar/desabilitar sensor**. Cada comando **entra no log** (🎛️), **não** gera desfazer/refazer e **persiste** ao voltar para a edição (o RESET zera só os níveis/tempo, mantendo os comandos).
- **Controle de velocidade** — 1x / 5x / 30x / 120x roda N ticks por frame **sem alterar o `dt`** da física (seção 7).

## Persistência

Export/import manual via `.json`: **Salvar** baixa `{nome}.json`; **Carregar** valida a versão do schema e reconstrói o grafo. Um `.json` malformado ou incompatível nunca quebra a aplicação — é recusado com mensagens de erro. Além disso, um **autosave** automático em `localStorage` preserva o trabalho entre recarregamentos (restaurado ao reabrir; só ativo depois que o projeto deixa de ser o exemplo intocado — **♻ Restaurar exemplo** volta ao demo e limpa o autosave).

## Fora de escopo

CFD real (Navier-Stokes) · evaporação · reservatórios de seção variável (cone, esfera) · prioridade manual entre sensores · backend/nuvem · app mobile/desktop nativo.

Ver [`CHANGELOG.md`](./CHANGELOG.md) para a evolução.

## Licença

[GNU AGPL v3 ou posterior](./LICENSE) (`AGPL-3.0-or-later`), a mesma do Free Form Certificate. Código de terceiros sob MIT, BSD ou Unlicense pode ser incorporado mantendo o aviso de licença original; código só GPL-2.0 (sem "ou posterior") não é compatível.

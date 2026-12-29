/**
 * HydroFlow — Solver da rede de junções (extraído do motor).
 *
 * Resolve as sub-redes de gravidade que contêm JUNÇÕES como uma pequena REDE DE VAZÃO, para a junção realmente DIVIDIR (bifurcar) e SOMAR (unir) o fluxo,
 * conservando massa no nó. Reservatórios são nós de carga FIXA (a superfície); junções são nós de carga INCÓGNITA, resolvida por iteração (Gauss-Seidel +
 * bisseção) até o fluxo líquido no nó zerar. Cada "run" de tubos em série entre dois nós vira uma aresta: velocidade de saída pela menor seção e, com atrito, a perda somada de cada tubo (#89).
 *
 * `GrafoIndex`, `FluxoResolvido` e `reservatorioVazio` vêm de `grafo.ts` (o índice de grafo comum), as leis de vazão de `hidraulica.ts` e as perdas de
 * `vazaoPecas.ts`.
 */
import {
  isBomba,
  isConsumo,
  isFonte,
  isReservatorio,
  isTubo,
  type Peca,
  type PecaDe,
  type PropsJuncao,
  type Unidades,
} from '../domain/types';
import { areaSecaoM2, areaTuboM2, vazaoParaM3 } from './geometria';
import { curvaBomba, vazaoBombaOperacao, vazaoGravidadeM3, vazaoSerieM3, COMPRIMENTO_PADRAO_M, HW_C_PADRAO, type ModeloAtrito } from './hidraulica';
import { RUGOSIDADE_PADRAO_MM } from './fisica';
import { metrosPorComprimento } from '../domain/unidades';
import { reservatorioVazio, type FluxoResolvido, type GrafoIndex } from './grafo';
import { hfTubosM, tomadaNoReservatorio } from './vazaoPecas';
import { valorNoTempo } from '../domain/geradorVazao';

/** Bomba acoplada à rede (com atrito): a vazão depende da carga do nó. */
interface ContribBomba {
  no: string;
  sucId: string;
  sucHeadM: number;
  baseM3: number;
  kEffM3: number;
  /** Teto da bomba (m³/s; Infinity = sem) — #99. */
  maxM3: number;
  tubosSuc: string[];
  peId: string;
  /** O run do recalque até o nó; ausente quando a própria bomba é o nó (várias saídas, #111). */
  run?: ArestaRede;
}

/** Consumo ligado à rede: retira `min(demanda, capacidade do run sobre a carga acima da saída)` — a saída está à pressão atmosférica na `cota` do consumo. */
interface ContribConsumo {
  no: string;
  demM3: number;
  saidaM: number;
  run: ArestaRede;
  peId: string;
}

/** Uma aresta da rede: um "run" de tubos em série entre dois nós (junção/reserv.). */
/** Prefixo do nó de uma ponta solta (#110): `SOLTA + id do tubo`. Não é peça do projeto; tem carga fixa (a cota do tubo) e só recebe. */
const SOLTA = '@solta:';

interface ArestaRede {
  a: string;
  b: string;
  /** Só na aresta que termina numa ponta solta: a carga (m) da descarga à atmosfera, a cota do tubo da ponta (#110). */
  cotaSoltaM?: number;
  /** Junções de PASSAGEM (duas ligações, #111) dentro do run, com `k` = quantos tubos do run vêm antes dela, a partir de `a`. Não são nós: a água passa sem
   *  perder a carga de velocidade ali, e só a pressão delas é verificada (sifão). */
  internas: { id: string; k: number }[];
  /** Altura da tomada no lado do reservatório `a`, quando o run começa num reservatório (#111). */
  tapA?: number;
  /** Bombas PARADAS atravessadas pelo run (#111): a passagem perde `Q/k` metros (k da curva; 0 = sem perda), e `alinhado` diz se a→b segue a seta. */
  bombas: { id: string; alinhado: boolean; kM3: number }[];
  /** Menor seção do caminho (m²): a dos tubos ou, se for mais estreita, a da junção numa ponta — a que dá a velocidade de saída. */
  area: number;
  /** Menor seção dos TUBOS do run (m²), sem a junção — a perda por atrito é a dos tubos, com a velocidade de cada um (#102). */
  areaTubos: number;
  tubos: string[];
  /** Por tubo: traversal a→b coincide com o sentido origem→destino do tubo? */
  alinhado: Record<string, boolean>;
  /** Altura da tomada (relativa à base) no lado do reservatório `b`, quando `b` é reservatório e há um tubo adjacente. Um reservatório só fornece se o nível
   *  estiver ACIMA dessa tomada. undefined = sem tomada em altura (tap no fundo). */
  tapB?: number;
  /** Comprimento SOMADO dos tubos do run (m) — a perda de um run de um tubo só (com mais tubos, `hfTubosM` soma tubo a tubo). */
  comprimentoM: number;
  /** Menor diâmetro de tubo do run (mm) — o do tubo, num run de um tubo só. */
  diamMinMM: number;
  /** Menor coeficiente C (Hazen-Williams) do run. */
  coefC: number;
  /** Maior rugosidade ε (mm) do run — a mais áspera (Darcy-Weisbach). */
  rugosidadeMM: number;
  /** Uma retenção (checkValve) no run bloqueia o fluxo a→b / b→a — o sentido contra a seta do tubo que a tem (#89). */
  bloqueiaAB?: boolean;
  bloqueiaBA?: boolean;
}

/**
 * Marca em `resolvidos` os tubos tratados (o laço de gravidade os ignora) e anota a telemetria. Um run soma as perdas de cada tubo; uma retenção num tubo
 * do run bloqueia o sentido contra a seta dele, e uma boia fechada bloqueia o run (#89). Um reservatório vazio pode gerar leve fluxo fantasma na rede (o clamp de volume evita drená-lo abaixo de zero).
 *
 * Elevação de junção (#59): a carga resolvida é a PIEZOMÉTRICA, que já embute a elevação — por isso a `cota` da junção não entra no balanço (somá-la contaria a
 * elevação duas vezes). Ela entra na PRESSÃO do nó: carga − cota. Abaixo de zero, a junção está acima da linha piezométrica (ponto alto / sifão) e vai para
 * `subpressao`. Abaixo de −`hAtmVaporM` (a coluna que a atmosfera sustenta acima da pressão de vapor, ~10 m de água), a coluna ROMPE: a junção vai também para
 * `colunaRompida` e deixa de conduzir — os runs que a tocam e os consumos ligados a ela ficam sem vazão. Rompe-se uma junção por rodada, a pior, e a rede é
 * resolvida de novo, porque romper uma alivia as demais.
 */
export function resolverGravidadeComJuncoes(
  idx: GrafoIndex,
  g: number,
  u: Unidades,
  tempo: number,
  fluxos: FluxoResolvido[],
  vazoes: Record<string, number>,
  resolvidos: Set<string>,
  driversResolvidos: Set<string>,
  bombasASeco: string[],
  refluxos: string[],
  atrito: boolean,
  modelo: ModeloAtrito,
  muPas: number,
  hAtmVaporM: number,
  subpressao: string[],
  colunaRompida: string[],
  conexoesFonteResolvidas: Set<string>,
): void {
  const kL = metrosPorComprimento(u);
  const ehCandidato = (p: Peca | undefined): p is PecaDe<'tubo'> =>
    !!p &&
    isTubo(p) &&
    vazoes[p.id] === undefined &&
    !p.props.ladrao &&
    !(p.props.registro !== undefined && !p.props.registro.aberto);
  // Sucção de uma bomba utilizável: caminho aberto até um reservatório com água acima do bocal.
  const succao = (b: PecaDe<'bomba'>): { res: PecaDe<'reservatorio'>; tubos: string[] } | null => {
    const cs = idx.resolverFluxo(b.id, 'up');
    if (!cs.aberto || !cs.res) return null;
    if (reservatorioVazio(cs.res) || (cs.res.props.nivel ?? 0) <= tomadaNoReservatorio(idx, cs.tubos, cs.res.id) + 1e-9) return null;
    return { res: cs.res, tubos: cs.tubos };
  };
  // Bomba PARADA com uma entrada e uma saída (#111): conduz por gravidade como um ponto do run, com a resistência da passagem (#91).
  const bombaParada = (p: Peca | undefined): p is PecaDe<'bomba'> =>
    !!p && isBomba(p) && !p.props.ligada && vazoes[p.id] === undefined && (idx.entrada.get(p.id)?.length ?? 0) === 1 && (idx.saida.get(p.id)?.length ?? 0) === 1;
  // Bomba LIGADA com várias saídas (#111): o recalque vira um NÓ da rede (um barrilete), com uma curva só, e cada saída é um run dele. Antes ela era um
  // terminal com a curva inteira na saída que entrava na rede, e as outras saídas não recebiam nada.
  const bombaNo = (p: Peca | undefined): p is PecaDe<'bomba'> =>
    !!p && isBomba(p) && !!p.props.ligada && vazoes[p.id] === undefined && (idx.saida.get(p.id)?.length ?? 0) > 1 && succao(p) !== null;
  const ehTerminal = (p: Peca | undefined): boolean =>
    !!p && (isConsumo(p) || isFonte(p) || isBomba(p)) && vazoes[p.id] === undefined && !bombaParada(p) && !bombaNo(p);
  const juncoes = [...idx.porId.values()].filter((p) => p.tipo === 'juncao');
  const cargaRes = (r: PecaDe<'reservatorio'>): number => ((r.cota ?? 0) + (r.props.nivel ?? 0)) * kL;
  const vizinhosDe = (id: string): string[] => [
    ...(idx.entrada.get(id) ?? []).map((c) => c.origem),
    ...(idx.saida.get(id) ?? []).map((c) => c.destino),
  ];
  // Um reservatório só FORNECE água acima da TOMADA por onde a aresta o toca (e, no mínimo, acima do fundo — tomada 0). Sem coluna acima do bocal não há o que
  // escoar, ainda que a carga (cota + nível) seja alta pela elevação. Sem isso, o solver usaria a cota de fundo como carga fixa e criaria fluxo
  // FANTASMA saindo do tanque (ex.: o "superior" já esvaziado empurrando água pela União para o "meio", ou fornecendo por uma tomada acima do próprio nível). O
  // clamp de volume não bastava: a vazão calculada (e a seta de refluxo) ficavam acesas. `tap` é a altura da tomada relativa à base (0 = fundo).
  const podeFornecer = (n: string, tap: number): boolean => {
    if (n.startsWith(SOLTA)) return false; // a ponta solta só recebe (#110)
    const pe = idx.porId.get(n);
    if (!pe || !isReservatorio(pe)) return true; // junção sempre "fornece"
    return (pe.props.nivel ?? 0) > tap + 1e-9;
  };

  const compVisitada = new Set<string>();
  for (const j0 of juncoes) {
    if (compVisitada.has(j0.id)) continue;

    // --- Componente: BFS por junções + tubos candidatos; reservatório = fronteira;
    // consumo/fonte/bomba = TERMINAIS (nós de vazão, também fronteira).
    const juncSet = new Set<string>();
    const tuboSet = new Set<string>();
    const resSet = new Set<string>();
    const terminais = new Set<string>();
    const bombasNo = new Set<string>();
    const fila = [j0.id];
    const vis = new Set([j0.id]);
    while (fila.length) {
      const id = fila.pop()!;
      const pe = idx.porId.get(id)!;
      if (pe.tipo === 'juncao') {
        juncSet.add(id);
        compVisitada.add(id);
      } else if (isTubo(pe)) tuboSet.add(id);
      else if (bombaNo(pe)) bombasNo.add(id);
      // Do nó de recalque só se segue para as saídas: a sucção não é parte da rede.
      const vizinhos = bombaNo(pe) ? (idx.saida.get(id) ?? []).map((c) => c.destino) : vizinhosDe(id);
      for (const v of vizinhos) {
        const vp = idx.porId.get(v);
        if (!vp) continue;
        if (isReservatorio(vp)) {
          resSet.add(v);
        } else if (bombaNo(vp)) {
          if (!vis.has(v)) {
            vis.add(v);
            fila.push(v);
          }
        } else if (ehTerminal(vp)) {
          terminais.add(v);
        } else if ((vp.tipo === 'juncao' || ehCandidato(vp) || bombaParada(vp)) && !vis.has(v)) {
          vis.add(v);
          fila.push(v);
        }
      }
    }

    // --- Runs (arestas) entre nós: caminha de um nó pelos tubos em série.
    const areaJuncao = (id: string): number => {
      const pe = idx.porId.get(id);
      const d = pe && pe.tipo === 'juncao' ? (pe.props as PropsJuncao).diametro : undefined;
      return d && d > 0 ? areaTuboM2(d) : Infinity;
    };
    // Junção de passagem: exatamente duas ligações (#111). As demais são os NÓS da rede, de carga incógnita.
    const passante = (id: string): boolean => {
      if (idx.porId.get(id)?.tipo !== 'juncao') return false;
      const v = vizinhosDe(id);
      return v.length === 2 && v[0] !== v[1];
    };
    const juncNos = [...juncSet].filter((j) => !passante(j));
    // Nós de carga incógnita: as junções que não são de passagem e os recalques das bombas com várias saídas.
    const nos = [...juncNos, ...bombasNo];
    const ehNo = new Set(nos);
    const caminhar = (de: string, primeiro: string): ArestaRede | null => {
      let prev = de;
      let cur = primeiro;
      const tubos: string[] = [];
      const alinhado: Record<string, boolean> = {};
      let area = Infinity;
      let comprimentoM = 0;
      let diamMinMM = Infinity;
      let coefC = Infinity;
      let rugMax = 0;
      let bloqueiaAB = false;
      let bloqueiaBA = false;
      const internas: { id: string; k: number }[] = [];
      const bombas: { id: string; alinhado: boolean; kM3: number }[] = [];
      let areaInterna = Infinity;
      // Tomada no reservatório de partida (runs que começam num reservatório, #111): a do primeiro tubo na porta que o toca.
      const tapInicio = (): number | undefined => {
        const r = idx.porId.get(de);
        if (!r || !isReservatorio(r) || !tubos.length) return undefined;
        const t = idx.porId.get(tubos[0]!) as PecaDe<'tubo'>;
        return (idx.saida.get(de) ?? []).some((c) => c.destino === tubos[0]) ? (t.props.alturaEntrada ?? 0) : (t.props.alturaSaida ?? 0);
      };
      const local = new Set<string>([de]);
      for (let guard = 0; guard < 1000; guard++) {
        const pe = idx.porId.get(cur);
        if (!pe) return null;
        if (isReservatorio(pe) || (pe.tipo === 'juncao' && !passante(cur)) || bombasNo.has(cur)) {
          // Tomada no lado do reservatório: altura do bocal do último tubo (o adjacente, = prev) na porta que toca o reservatório. Conexão
          // tubo→reservatório usa alturaSaida; reservatório→tubo usa alturaEntrada.
          let tapB: number | undefined;
          if (isReservatorio(pe) && tubos.length) {
            const ult = idx.porId.get(prev) as PecaDe<'tubo'>;
            const tuboEntraNoRes = (idx.entrada.get(cur) ?? []).some((c) => c.origem === prev);
            tapB = tuboEntraNoRes ? (ult.props.alturaSaida ?? 0) : (ult.props.alturaEntrada ?? 0);
          }
          return {
            a: de,
            b: cur,
            internas,
            bombas,
            tapA: tapInicio(),
            area: Math.min(tubos.length ? area : areaTuboM2(1000), areaInterna),
            areaTubos: tubos.length ? area : areaTuboM2(1000),
            tubos,
            alinhado,
            tapB,
            comprimentoM,
            diamMinMM: tubos.length ? diamMinMM : 1000,
            coefC: tubos.length ? coefC : HW_C_PADRAO,
            rugosidadeMM: tubos.length ? rugMax : RUGOSIDADE_PADRAO_MM,
            bloqueiaAB,
            bloqueiaBA,
          };
        }
        if (pe.tipo === 'juncao') {
          // Junção de PASSAGEM (#111): o run segue através dela, como se fosse um ponto do tubo. Antes cada trecho até ela era um run, e cada um perdia a
          // carga de velocidade inteira — uma junção no meio de um tubo reto cortava a vazão por √2.
          internas.push({ id: cur, k: tubos.length });
          areaInterna = Math.min(areaInterna, areaJuncao(cur));
          local.add(cur);
          const seguinte = vizinhosDe(cur).find((v) => v !== prev && !local.has(v));
          if (seguinte === undefined) return null;
          prev = cur;
          cur = seguinte;
          continue;
        }
        if (bombaParada(pe)) {
          // Passagem pela bomba parada (#91, #111): segue para o outro lado; a retenção bloqueia o sentido contra a seta da bomba.
          const alinhadaB = (idx.entrada.get(cur) ?? []).some((c) => c.origem === prev);
          bombas.push({ id: cur, alinhado: alinhadaB, kM3: vazaoParaM3(curvaBomba(pe.props).k, u) });
          if (pe.props.retencao) {
            if (alinhadaB) bloqueiaBA = true;
            else bloqueiaAB = true;
          }
          local.add(cur);
          const seguinte = vizinhosDe(cur).find((v) => v !== prev && !local.has(v));
          if (seguinte === undefined) return null;
          prev = cur;
          cur = seguinte;
          continue;
        }
        if (!ehCandidato(pe)) return null;
        if (pe.props.boia && !(pe.props.boia.aberta ?? true)) return null; // boia fechada bloqueia o run
        tubos.push(cur);
        // traversal prev→cur→next; alinhado = prev é o lado de ENTRADA de cur (conexão prev→cur), i.e., a travessia segue origem→destino do tubo.
        alinhado[cur] = (idx.entrada.get(cur) ?? []).some((c) => c.origem === prev);
        if (pe.props.checkValve) {
          if (alinhado[cur]) bloqueiaBA = true; // só deixa passar a→b
          else bloqueiaAB = true;
        }
        area = Math.min(area, areaTuboM2(pe.props.diametro));
        diamMinMM = Math.min(diamMinMM, pe.props.diametro);
        comprimentoM += (pe.props.comprimento ?? COMPRIMENTO_PADRAO_M) * kL;
        coefC = Math.min(coefC, pe.props.coefC ?? HW_C_PADRAO);
        rugMax = Math.max(rugMax, pe.props.rugosidade ?? RUGOSIDADE_PADRAO_MM);
        local.add(cur);
        const next = vizinhosDe(cur).find((v) => v !== prev && !local.has(v));
        if (next === undefined) {
          // Ponta SOLTA (#110): o tubo não tem nada além de `prev` ligado. É uma saída à atmosfera na cota do tubo — um nó de carga fixa que só recebe.
          // Antes o run era descartado e os tubos ficavam marcados como resolvidos sem fluxo: a rede não drenava por ali.
          const deTipo = idx.porId.get(de);
          if ((deTipo?.tipo === 'juncao' || (deTipo && isReservatorio(deTipo))) && vizinhosDe(cur).every((v) => v === prev)) {
            return {
              a: de,
              b: SOLTA + cur,
              internas,
              bombas,
              tapA: tapInicio(),
              area: Math.min(area, areaInterna),
              areaTubos: area,
              tubos,
              alinhado,
              comprimentoM,
              diamMinMM,
              coefC,
              rugosidadeMM: rugMax,
              bloqueiaAB,
              bloqueiaBA,
              cotaSoltaM: (pe.cota ?? 0) * kL,
            };
          }
          return null; // beco (ambiente) → sem aresta
        }
        prev = cur;
        cur = next;
      }
      return null;
    };

    const arestas: ArestaRede[] = [];
    const chaves = new Set<string>();
    const runsDe = (origens: Iterable<string>, aceita: (ar: ArestaRede, de: string) => boolean): void => {
      for (const j of origens) {
        // Do recalque-nó, só as saídas: a sucção não é um run (#111).
        for (const viz of bombasNo.has(j) ? (idx.saida.get(j) ?? []).map((c) => c.destino) : vizinhosDe(j)) {
          const ar = caminhar(j, viz);
          if (!ar || !aceita(ar, j)) continue;
        const chave = ar.tubos.length ? [...ar.tubos].sort().join('|') : `direto:${[ar.a, ar.b].sort().join('-')}`;
          if (chaves.has(chave)) continue;
          chaves.add(chave);
          ar.area = Math.min(ar.area, areaJuncao(ar.a), areaJuncao(ar.b));
          arestas.push(ar);
        }
      }
    };
    runsDe(nos, () => true);
    // Runs que ligam dois reservatórios (ou um reservatório e uma ponta solta) só por junções de passagem: não tocam nenhum nó (#111).
    runsDe(resSet, (ar, de) => ar.b !== de && ar.internas.length > 0 && ar.internas.every((i) => juncSet.has(i.id)) && (resSet.has(ar.b) || ar.cotaSoltaM !== undefined));

    // --- Carga de cada nó: reservatório fixo, junção incógnita.
    const carga = new Map<string, number>();
    for (const rid of resSet) carga.set(rid, cargaRes(idx.porId.get(rid) as PecaDe<'reservatorio'>));
    for (const ar of arestas) if (ar.cotaSoltaM !== undefined) carga.set(ar.b, ar.cotaSoltaM); // ponta solta: atmosfera na cota do tubo
    const cargaDe = (n: string): number => carga.get(n) ?? 0;
    const repHead = resSet.size ? Math.max(...[...resSet].map(cargaDe)) : 0; // p/ o lift da bomba

    // --- Terminais → injeção de vazão (m³/s) no nó em que se ligam. + = entra.
    // Além de entrar no solve das cargas, cada terminal também vira uma OFERTA ou DEMANDA REAL de volume (com origem/destino), casada adiante às trocas dos
    // reservatórios — para o volume aplicado conservar massa mesmo sob limite.
    const injecao = new Map<string, number>();
    const runsTerminais: { run: ArestaRede; q: number; para: string; id: string }[] = []; // telemetria
    const ofertasTerm: { origem: string | null; vol: number; no: string }[] = [];
    const demandasTerm: { destino: string | null; vol: number; no: string }[] = [];
    const contribBombas: ContribBomba[] = []; // bombas acopladas (atrito)
    const contribConsumos: ContribConsumo[] = []; // consumos: retirada dependente da carga do nó
    for (const t of terminais) {
      const pe = idx.porId.get(t)!;
      // acha o run do terminal até o nó (junção/reservatório) da rede.
      let run: ArestaRede | null = null;
      for (const viz of vizinhosDe(t)) {
        if (!(vis.has(viz) || resSet.has(viz))) continue;
        run = caminhar(t, viz);
        if (run) break;
      }
      if (!run || !ehNo.has(run.b)) continue; // só injetamos num NÓ (junção de passagem não é nó)
      const noAtar = run.b;
      let q = 0; // m³/s, + = entra no nó
      if (isConsumo(pe)) {
        // A retirada depende da carga do nó (o tubo do consumo e a cota da saída a limitam): resolvida no Gauss-Seidel e finalizada após o solve (#87).
        const dem = pe.props.aberto === false ? 0 : valorNoTempo(pe.props.gerador, tempo);
        contribConsumos.push({ no: noAtar, demM3: vazaoParaM3(Math.max(0, dem), u), saidaM: (pe.cota ?? 0) * kL, run, peId: pe.id });
        driversResolvidos.add(pe.id);
        continue;
      } else if (isFonte(pe)) {
        // Só a saída que entra NESTA rede: as demais seguem com `calcularFonte` (divisão por `vazaoAlocada`). A boia da fonte vigia o reservatório a jusante
        // dessa saída (#87).
        const saidas = idx.saida.get(pe.id) ?? [];
        const c = saidas.find((x) => x.destino === run.tubos[0] || x.destino === run.b);
        if (!c) continue;
        conexoesFonteResolvidas.add(c.id);
        const vazaoFonte = valorNoTempo(pe.props.gerador, tempo);
        let qUser = saidas.length > 1 ? (c.vazaoAlocada ?? 0) : (c.vazaoAlocada ?? vazaoFonte);
        const alvo = idx.resolverFluxo(c.destino, 'down').res;
        if (pe.props.boia && alvo && !(pe.props.boia.aberta ?? true)) qUser = 0; // estado do passo 2b (#109)
        q = vazaoParaM3(Math.max(0, qUser), u); // fonte injeta
        if (q > 0) ofertasTerm.push({ origem: null, vol: q, no: noAtar }); // vem do ambiente
        injecao.set(noAtar, (injecao.get(noAtar) ?? 0) + q);
        runsTerminais.push({ run, q, para: noAtar, id: pe.id });
        vazoes[pe.id] = (vazoes[pe.id] ?? 0) + q; // as outras saídas somam em `calcularFonte`
        continue;
      } else if (isBomba(pe)) {
        if (pe.props.ligada) {
          // Sucção como a da bomba fora da rede (#110): respeita registro e boia do caminho, e fica a seco com o nível no bocal de sucção.
          const cs = idx.resolverFluxo(pe.id, 'up');
          const suc = cs.aberto ? cs.res : null;
          if (suc && (reservatorioVazio(suc) || (suc.props.nivel ?? 0) <= tomadaNoReservatorio(idx, cs.tubos, suc.id) + 1e-9)) {
            bombasASeco.push(pe.id);
          } else if (suc) {
            const curva = curvaBomba(pe.props);
            // Ponto de operação ACOPLADO à rede, com ou sem atrito (#88): a bomba vence a carga do NÓ (não a do reservatório mais alto da rede) + o atrito
            // da sucção e do seu recalque até o nó. Resolvida no Gauss-Seidel; finalizada após o solve.
            contribBombas.push({
              no: noAtar,
              sucId: suc.id,
              sucHeadM: cargaRes(suc),
              baseM3: vazaoParaM3(curva.base, u),
              kEffM3: vazaoParaM3(curva.k, u),
              maxM3: pe.props.vazaoMaxima !== undefined ? vazaoParaM3(pe.props.vazaoMaxima, u) : Infinity,
              tubosSuc: idx.resolverFluxo(pe.id, 'up').tubos,
              peId: pe.id,
              run,
            });
            driversResolvidos.add(pe.id);
            continue; // injeção/oferta/telemetria da bomba são feitas após o solve
          }
        }
      }
      injecao.set(noAtar, (injecao.get(noAtar) ?? 0) + q);
      runsTerminais.push({ run, q, para: noAtar, id: pe.id });
      vazoes[pe.id] = Math.abs(q);
      driversResolvidos.add(pe.id);
    }

    // Recalque-nó (#111): a bomba injeta no próprio nó pela curva, com o atrito da sucção; cada saída é um run.
    for (const id of bombasNo) {
      const pe = idx.porId.get(id) as PecaDe<'bomba'>;
      const suc = succao(pe)!;
      const curva = curvaBomba(pe.props);
      contribBombas.push({
        no: id,
        sucId: suc.res.id,
        sucHeadM: cargaRes(suc.res),
        baseM3: vazaoParaM3(curva.base, u),
        kEffM3: vazaoParaM3(curva.k, u),
        maxM3: pe.props.vazaoMaxima !== undefined ? vazaoParaM3(pe.props.vazaoMaxima, u) : Infinity,
        tubosSuc: suc.tubos,
        peId: id,
      });
      driversResolvidos.add(id);
    }
    // Bombas paradas atravessadas: a vazão delas vem do run (o laço dos elementos ativos não as recalcula).
    for (const ar of arestas) for (const b of ar.bombas) driversResolvidos.add(b.id);

    if (resSet.size === 0 && !arestas.some((ar) => ar.cotaSoltaM !== undefined) && injecao.size === 0 && contribBombas.length === 0 && contribConsumos.length === 0) continue; // nada a mover
    if (arestas.length === 0) continue;

    // Bombas acopladas por nó + a vazão da bomba dada a carga do nó `hJ`: ponto de operação (curva ∩ sistema) com a estática = hJ − carga da sucção e o atrito
    // da sucção. A jusante já está embutido em hJ (as arestas têm atrito).
    const bombasPorNo = new Map<string, ContribBomba[]>();
    for (const b of contribBombas) {
      const arr = bombasPorNo.get(b.no);
      if (arr) arr.push(b);
      else bombasPorNo.set(b.no, [b]);
    }
    const qBomba = (b: ContribBomba, hJ: number): number =>
      b.run?.bloqueiaAB ? 0 : Math.min(b.maxM3, Math.max(
        0,
        vazaoBombaOperacao(b.baseM3, b.kEffM3, hJ - b.sucHeadM, (x) =>
          atrito ? hfTubosM(idx, [...b.tubosSuc, ...(b.run?.tubos ?? [])], x, u, g, modelo, muPas) : 0,
        ),
      ));

    const consumosPorNo = new Map<string, ContribConsumo[]>();
    for (const c of contribConsumos) {
      const arr = consumosPorNo.get(c.no);
      if (arr) arr.push(c);
      else consumosPorNo.set(c.no, [c]);
    }
    const arestasDe = new Map<string, ArestaRede[]>();
    for (const j of nos) arestasDe.set(j, []);
    for (const ar of arestas) {
      if (ehNo.has(ar.a)) arestasDe.get(ar.a)!.push(ar);
      if (ehNo.has(ar.b)) arestasDe.get(ar.b)!.push(ar);
    }
    // init junção = média das cargas conhecidas dos vizinhos.
    for (const j of nos) {
      const hs = arestasDe
        .get(j)!
        .map((ar) => carga.get(ar.a === j ? ar.b : ar.a))
        .filter((x): x is number => x !== undefined);
      carga.set(j, hs.length ? hs.reduce((s, x) => s + x, 0) / hs.length : repHead);
    }
    // Magnitude da vazão numa aresta para uma carga |dh| (m): Torricelli puro ou, com o atrito ligado, a lei do tubo (Hazen-Williams/Darcy-Weisbach).
    // Com mais de um tubo no run e o atrito ligado, as perdas se somam tubo a tubo (#89); um tubo só usa a própria lei. Uma junção mais estreita que os
    // tubos é um orifício: dá a velocidade de saída, mas o atrito continua sendo o de cada tubo, com a velocidade e o diâmetro dele (#102). Antes a lei do
    // tubo recebia a área da junção com o diâmetro do tubo, e o atrito saía com a velocidade de um e o diâmetro do outro.
    const magVazao = (ar: ArestaRede, absDh: number): number =>
      ar.bombas.length > 0
        ? magComBombas(ar, absDh)
        : atrito && (ar.tubos.length > 1 || ar.area < ar.areaTubos)
        ? vazaoSerieM3(ar.area, absDh, g, (q) => hfTubosM(idx, ar.tubos, q, u, g, modelo, muPas))
        : vazaoGravidadeM3(atrito, ar.area, ar.diamMinMM, ar.comprimentoM, ar.coefC, absDh, g, {
            modelo,
            rugosidadeMM: ar.rugosidadeMM,
            muPas,
          });
    // Run com bombas paradas (#111): a lei em série do run, mais a perda de cada passagem (Q/k). Sem tubo, não há seção para a lei de vazão (como em #91).
    function magComBombas(ar: ArestaRede, absDh: number): number {
      if (ar.tubos.length === 0) return 0;
      const perdaBombas = (q: number): number => ar.bombas.reduce((s, b) => s + (b.kM3 > 0 ? q / b.kM3 : 0), 0);
      const temPerda = atrito || ar.bombas.some((b) => b.kM3 > 0);
      return vazaoSerieM3(ar.area, absDh, g, temPerda ? (q) => perdaBombas(q) + (atrito ? hfTubosM(idx, ar.tubos, q, u, g, modelo, muPas) : 0) : undefined);
    }
    // Vazão a→b permitida pelas retenções do run.
    const retencao = (ar: ArestaRede, qAB: number): number => ((qAB > 0 && ar.bloqueiaAB) || (qAB < 0 && ar.bloqueiaBA) ? 0 : qAB);
    // Retirada do consumo com o nó na carga `hJ`: a demanda, limitada pelo que o run entrega sobre a carga acima da saída (zero com o nó abaixo dela).
    const qConsumo = (c: ContribConsumo, hJ: number): number =>
      c.demM3 > 0 && !c.run.bloqueiaBA ? Math.min(c.demM3, magVazao(c.run, Math.max(0, hJ - c.saidaM))) : 0;
    const rompidas = new Set<string>(); // junções com a coluna rompida (não conduzem)
    // Carga que a água precisa vencer para ENTRAR num reservatório pelo bocal do run: a superfície ou, se o bocal estiver acima dela, o próprio bocal (#92).
    const cargaRecebe = (ar: ArestaRede, n: string): number => {
      const pe = idx.porId.get(n);
      const tap = n === ar.b ? ar.tapB : n === ar.a ? ar.tapA : undefined;
      if (!pe || !isReservatorio(pe) || !tap) return cargaDe(n);
      return Math.max(cargaDe(n), ((pe.cota ?? 0) + tap) * kL);
    };
    const runRompido = (ar: ArestaRede): boolean => rompidas.has(ar.a) || rompidas.has(ar.b) || ar.internas.some((i) => rompidas.has(i.id));
    const fluxoEntra = (ar: ArestaRede, hJ: number, outro: string): number => {
      if (runRompido(ar)) return 0;
      const h0 = cargaDe(outro);
      const dh = h0 < hJ ? Math.min(0, cargaRecebe(ar, outro) - hJ) : h0 - hJ;
      const bruto = Math.sign(dh) * magVazao(ar, Math.abs(dh));
      const q = outro === ar.a ? retencao(ar, bruto) : -retencao(ar, -bruto); // + = entra na junção
      // `outro` é a ponta oposta à junção; a tomada só existe quando é o reserv. b.
      const tap = outro === ar.b ? (ar.tapB ?? 0) : 0;
      return q > 0 && !podeFornecer(outro, tap) ? 0 : q; // abaixo da tomada não fornece
    };
    // --- Gauss-Seidel + bisseção (com bordas adaptativas p/ as injeções).
    const resolverCargas = (): void => {
      for (let it = 0; it < 300; it++) {
        let maxD = 0;
        for (const j of nos) {
          if (rompidas.has(j)) continue;
          const inc = arestasDe.get(j)!;
          if (inc.length === 0) continue;
          const outros = inc.map((ar) => (ar.a === j ? ar.b : ar.a));
          const inj = injecao.get(j) ?? 0;
          const bombas = bombasPorNo.get(j) ?? [];
          const consumos = consumosPorNo.get(j) ?? [];
          const net = (h: number): number =>
            inc.reduce((s, ar, k) => s + fluxoEntra(ar, h, outros[k]!), 0) +
            inj +
            bombas.reduce((s, b) => s + qBomba(b, h), 0) - // bomba injeta no nó
            consumos.reduce((s, c) => s + qConsumo(c, h), 0); // consumo retira
          const hs = outros.map(cargaDe);
          let lo = Math.min(...hs);
          let hi = Math.max(...hs);
          for (let e = 0; e < 80 && net(lo) < 0; e++) lo -= Math.max(1, hi - lo);
          for (let e = 0; e < 80 && net(hi) > 0; e++) hi += Math.max(1, hi - lo);
          for (let bi = 0; bi < 70; bi++) {
            const mid = (lo + hi) / 2;
            if (net(mid) > 0) lo = mid;
            else hi = mid;
          }
          const nh = (lo + hi) / 2;
          maxD = Math.max(maxD, Math.abs(nh - cargaDe(j)));
          carga.set(j, nh);
        }
        if (maxD < 1e-7) break;
      }
    };
    // Pressão do nó (m de coluna) = carga − cota. Rompe a pior junção abaixo do limite do sifão e resolve de novo, até nenhuma passar dele.
    const cotaM = (id: string): number => (idx.porId.get(id)?.cota ?? 0) * kL;
    const pressaoM = (id: string): number => cargaDe(id) - cotaM(id);
    // Vazão a→b de uma aresta nas cargas atuais (o mesmo cálculo da aplicação abaixo).
    const vazaoAresta = (ar: ArestaRede): number => {
      if (runRompido(ar)) return 0; // coluna rompida não conduz
      const dh0 = cargaDe(ar.a) - cargaDe(ar.b);
      const dh = dh0 > 0 ? Math.max(0, cargaDe(ar.a) - cargaRecebe(ar, ar.b)) : -Math.max(0, cargaDe(ar.b) - cargaRecebe(ar, ar.a)); // entrando, vence o bocal
      let q = retencao(ar, Math.sign(dh) * magVazao(ar, Math.abs(dh))); // + = a→b
      if (q > 0 && !podeFornecer(ar.a, ar.tapA ?? 0)) q = 0;
      if (q < 0 && !podeFornecer(ar.b, ar.tapB ?? 0)) q = 0; // b abaixo da tomada não fornece
      return q;
    };
    // Pressão (m) numa junção de passagem: a carga do lado de onde a água vem, menos o atrito dos tubos até ela, a carga de velocidade e a cota. Sem
    // vazão, a coluna parada da ponta mais alta.
    const pressaoInterna = (ar: ArestaRede, ij: { id: string; k: number }): number => {
      const q = vazaoAresta(ar);
      if (Math.abs(q) < 1e-15) return Math.max(cargaDe(ar.a), cargaDe(ar.b)) - cotaM(ij.id);
      const trecho = q > 0 ? ar.tubos.slice(0, ij.k) : ar.tubos.slice(ij.k);
      const qa = Math.abs(q);
      const areaJ = Math.min(areaJuncao(ij.id), ...trecho.map((t) => areaTuboM2((idx.porId.get(t) as PecaDe<'tubo'>).props.diametro)), trecho.length ? Infinity : ar.area);
      const e = cargaDe(q > 0 ? ar.a : ar.b) - (atrito && trecho.length ? hfTubosM(idx, trecho, qa, u, g, modelo, muPas) : 0);
      return e - (qa * qa) / (2 * g * areaJ * areaJ) - cotaM(ij.id);
    };
    const internasTodas = arestas.flatMap((ar) => ar.internas.map((ij) => ({ ar, ij })));
    for (let rodada = 0; rodada <= juncSet.size; rodada++) {
      resolverCargas();
      let pior: string | null = null;
      let piorP = -hAtmVaporM;
      for (const j of juncNos) {
        if (!rompidas.has(j) && pressaoM(j) < piorP) [pior, piorP] = [j, pressaoM(j)];
      }
      for (const { ar, ij } of internasTodas) {
        if (rompidas.has(ij.id)) continue;
        const p = pressaoInterna(ar, ij);
        if (p < piorP) [pior, piorP] = [ij.id, p];
      }
      if (pior === null) break;
      rompidas.add(pior);
    }
    for (const j of juncNos) {
      if (rompidas.has(j)) {
        subpressao.push(j);
        colunaRompida.push(j);
      } else if (pressaoM(j) < -1e-9) subpressao.push(j);
    }
    for (const { ar, ij } of internasTodas) {
      if (rompidas.has(ij.id)) {
        subpressao.push(ij.id);
        colunaRompida.push(ij.id);
      } else if (pressaoInterna(ar, ij) < -1e-9) subpressao.push(ij.id);
    }

    // --- Aplica: fluxo por aresta, net por reservatório, telemetria + refluxo.
    const netRes = new Map<string, number>(); // + = saída líquida do reservatório
    const anotar = (ar: ArestaRede, qAB: number): void => {
      for (const b of ar.bombas) vazoes[b.id] = (b.alinhado ? qAB : -qAB) + 0; // bomba parada (+ 0 tira o −0): + no sentido da seta, − ao contrário (#91)
      for (const t of ar.tubos) {
        const s = ar.alinhado[t] ? qAB : -qAB; // sinal no sentido origem→destino do tubo
        vazoes[t] = s;
        if (s < -1e-9) refluxos.push(t); // fluindo contra a seta
      }
    };
    for (const ar of arestas) {
      const q = vazaoAresta(ar);
      if (ar.cotaSoltaM !== undefined) {
        if (q > 0) demandasTerm.push({ destino: null, vol: q, no: ar.a }); // sai pela ponta solta
        if (isReservatorio(idx.porId.get(ar.a)!)) netRes.set(ar.a, (netRes.get(ar.a) ?? 0) + q); // run direto reservatório → ponta (#111)
      } else {
        if (isReservatorio(idx.porId.get(ar.a)!)) netRes.set(ar.a, (netRes.get(ar.a) ?? 0) + q);
        if (isReservatorio(idx.porId.get(ar.b)!)) netRes.set(ar.b, (netRes.get(ar.b) ?? 0) - q);
      }
      anotar(ar, q);
    }
    // Telemetria dos runs de terminais. O run vai do terminal (a) ao nó (b), e `q` é o fluxo FAVOR DO NÓ — ou seja, exatamente o sentido a→b. Então `anotar`
    // recebe `q` direto (ele já converte para o sinal origem→destino de cada tubo).
    // Passar -q invertia o sinal: um tubo entre uma junção e um consumo (água indo para o consumo, sentido normal) aparecia como refluxo (violeta) sem ser.
    for (const { run, q } of runsTerminais) anotar(run, q);

    // --- Finaliza os CONSUMOS na carga já resolvida do nó: a vazão ENTREGUE (não a demandada) vai à telemetria e vira demanda de volume (#87).
    for (const c of contribConsumos) {
      const q = rompidas.has(c.no) ? 0 : qConsumo(c, cargaDe(c.no));
      vazoes[c.peId] = q;
      anotar(c.run, -q); // run consumo→nó: a água sai do nó, contra a→b
      if (q > 0) demandasTerm.push({ destino: null, vol: q, no: c.no });
    }

    // --- Finaliza as bombas ACOPLADAS (atrito): a vazão é o ponto de operação na carga JÁ resolvida do nó. Anota o cano de sucção (fora da rede), o run até o
    // nó e vira uma OFERTA de volume com origem na sucção.
    const ofertasBomba: { origem: string | null; vol: number }[] = [];
    for (const b of contribBombas) {
      const q = qBomba(b, cargaDe(b.no));
      vazoes[b.peId] = q;
      if (q > 0) {
        ofertasBomba.push({ origem: b.sucId, vol: q });
        for (const tb of b.tubosSuc) {
          vazoes[tb] = q;
          resolvidos.add(tb);
        }
        if (b.run) anotar(b.run, q); // run bomba→nó: q entra no nó, no sentido a→b (#110; com -q o recalque aparecia como refluxo)
      }
    }

    // --- Transferência de volume por rota DIRETA origem→destino (bipartite).
    // Descolar o dreno (reservatório→ambiente) do enchimento (ambiente→destino) faria o limite de volume (reservatório quase vazio) escalar SÓ o dreno,
    // criando água no destino (o refluxo fantasma da União com o superior no fim).
    // Casando cada FONTE real (reservatório que perde, fonte, bomba pela sucção) com cada SORVEDOURO real (reservatório que ganha, consumo) na proporção de
    // cada um, o escalonamento propaga aos destinos e a massa conserva.
    const ofertas: { origem: string | null; vol: number }[] = [...ofertasTerm, ...ofertasBomba];
    const demandas: { destino: string | null; vol: number }[] = [...demandasTerm];
    for (const [rid, net] of netRes) {
      if (net > 1e-12) ofertas.push({ origem: rid, vol: net });
      else if (net < -1e-12) demandas.push({ destino: rid, vol: -net });
    }
    const totalO = ofertas.reduce((s, o) => s + o.vol, 0);
    const totalD = demandas.reduce((s, d) => s + d.vol, 0);
    const T = Math.max(totalO, totalD, 1e-12); // normaliza (não superaloca se O≠D)
    // Limite do passo (#100, #111): a troca ENTRE reservatórios tende a um nível comum H* (média ponderada pelas áreas dos que trocam água). Nenhum
    // reservatório passa de H* num passo: quem perde cede até (h − H*)·A, quem ganha recebe até (H* − h)·A, e cada par leva a sua parte desses tetos. Quem
    // perde também não cede a água abaixo do bocal mais baixo pelo qual a rede o toca. Fonte, bomba, consumo e ponta solta não entram no nível comum nem
    // levam teto — o seu volume é limitado pelo esvaziamento da origem. Antes o teto só valia sem nenhum terminal, e com um consumo minúsculo na junção
    // os níveis de dois reservatórios se cruzavam a cada passo grande.
    const tetoPorRes = new Map<string, number>();
    const participantes = [...netRes.entries()].filter(([, n]) => Math.abs(n) > 1e-12).map(([rid]) => idx.porId.get(rid) as PecaDe<'reservatorio'>);
    if (participantes.length > 1) {
      const areas = participantes.map((r) => areaSecaoM2(r.props, u));
      const somaA = areas.reduce((s, a) => s + a, 0);
      if (somaA > 0) {
        const hEq = participantes.reduce((s, r, i) => s + cargaRes(r) * areas[i]!, 0) / somaA;
        participantes.forEach((r, i) => {
          let teto = Math.max(0, Math.abs(cargaRes(r) - hEq)) * areas[i]!;
          if ((netRes.get(r.id) ?? 0) > 0) {
            const taps = arestas.flatMap((ar) => [ar.a === r.id ? (ar.tapA ?? 0) : null, ar.b === r.id ? (ar.tapB ?? 0) : null]).filter((t): t is number => t !== null);
            const tap = taps.length ? Math.min(...taps) : 0;
            teto = Math.min(teto, Math.max(0, (r.props.nivel ?? 0) - tap) * kL * areas[i]!);
          }
          tetoPorRes.set(r.id, teto);
        });
      }
    }
    const comTeto = (id: string | null): boolean => id !== null && tetoPorRes.has(id);
    const somaOTeto = ofertas.filter((o) => comTeto(o.origem)).reduce((s, o) => s + o.vol, 0);
    const somaDTeto = demandas.filter((d) => comTeto(d.destino)).reduce((s, d) => s + d.vol, 0);
    for (const o of ofertas) {
      for (const d of demandas) {
        const vazao = (o.vol * d.vol) / T;
        if (vazao <= 1e-12) continue;
        if (!comTeto(o.origem) || !comTeto(d.destino)) {
          fluxos.push({ origem: o.origem, destino: d.destino, vazao });
          continue;
        }
        // Parte deste par nos tetos: a fração das trocas de `o` com reservatórios que vai para `d`, e a das de `d` que vem de `o`.
        const volMaxM3 = Math.min((tetoPorRes.get(o.origem!)! * d.vol) / somaDTeto, (tetoPorRes.get(d.destino!)! * o.vol) / somaOTeto);
        fluxos.push({ origem: o.origem, destino: d.destino, vazao, volMaxM3 });
      }
    }
    for (const t of tuboSet) resolvidos.add(t); // todo o componente foi tratado
  }
}

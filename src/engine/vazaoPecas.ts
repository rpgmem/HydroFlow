/**
 * HydroFlow — Vazão dos condutores/terminais por tipo de peça.
 *
 * A física de "quanto passa" em cada elemento fora da rede de junções: tubo por gravidade (Torricelli/atrito, com refluxo e ladrão), bomba (curva/ponto de
 * operação e múltiplas saídas), fonte (vazão fixa com boia) e consumo (demanda limitada pela capacidade do cano). O `simulador.ts` (o tick) orquestra estas
 * funções; a rede que bifurca/une em junções vive em `redeJuncoes.ts`.
 *
 * Cada função é PURA quanto ao estado do tick: recebe o índice de grafo, a peça e os acumuladores (fluxos/vazões/alertas) por parâmetro — nada de fechar sobre o
 * `tick`. Toda a matemática é em SI (m, m³/s, s).
 */
import { isTubo, type PecaDe, type Unidades } from '../domain/types';
import { areaTuboM2, vazaoParaM3 } from './geometria';
import {
  hfHazenWilliamsM,
  hfDarcyWeisbachM,
  vazaoBombaOperacao,
  vazaoGravidadeM3,
  COMPRIMENTO_PADRAO_M,
  HW_C_PADRAO,
  type ModeloAtrito,
  curvaBomba,
  vazaoSerieM3,
} from './hidraulica';
import { RUGOSIDADE_PADRAO_MM, pressaoHidrostaticaKPa, colunaPressaoM } from './fisica';
import { metrosPorComprimento } from '../domain/unidades';
import { boiaAberta } from './arbitragem';
import { valorNoTempo } from '../domain/geradorVazao';
import { cargaM, reservatorioVazio, type FluxoResolvido, type GrafoIndex } from './grafo';

export function calcularTubo(
  idx: GrafoIndex,
  tubo: PecaDe<'tubo'>,
  g: number,
  u: Unidades,
  fluxos: FluxoResolvido[],
  ladroesAtivos: string[],
  atrito: boolean,
  modelo: ModeloAtrito,
  muPas: number,
  cadeia?: string[],
): number {
  const { registro, boia, diametro, ladrao } = tubo.props;
  if (registro && !registro.aberto) return 0; // registro fechado

  const up = idx.resolverReservatorio(tubo.id, 'up', true);
  const down = idx.resolverReservatorio(tubo.id, 'down', true);
  // Sem reservatório a montante não há coluna d'água que gere fluxo por gravidade. Se o lado de montante é uma fonte/bomba (não-reservatório), quem
  // move a água é esse elemento ativo — o tubo não deve inventar refluxo.
  if (!up) return 0;

  const kL = metrosPorComprimento(u);
  // `cadeia`: os tubos em série entre os dois reservatórios (#89). A vazão soma as perdas de cada tubo; as tomadas são as dos tubos que tocam cada
  // reservatório; uma retenção em qualquer tubo bloqueia o refluxo. Sem `cadeia`, é o próprio tubo.
  const tubos = cadeia && cadeia.length > 0 ? cadeia : [tubo.id];
  const pecasCadeia = tubos.map((id) => idx.porId.get(id) as PecaDe<'tubo'>);
  const vazaoDe = (dh: number): number =>
    tubos.length > 1
      ? capacidadeSerieM3(idx, tubos, dh, g, u, atrito, modelo, muPas)
      : vazaoGravidadeM3(atrito, areaTuboM2(diametro), diametro, (tubo.props.comprimento ?? COMPRIMENTO_PADRAO_M) * kL, tubo.props.coefC ?? HW_C_PADRAO, dh, g, {
          modelo,
          rugosidadeMM: tubo.props.rugosidade ?? RUGOSIDADE_PADRAO_MM,
          muPas,
        });
  const checkValve = pecasCadeia.some((t) => t.props.checkValve);
  // Altura do bocal no reservatório `resId` (relativa à base): a do tubo da cadeia ligado a ele — `alturaEntrada` se o tubo sai dele, `alturaSaida` se entra.
  const tomadaEm = (resId: string, padrao: number): number => {
    for (const t of pecasCadeia) {
      if ((idx.entrada.get(t.id) ?? []).some((c) => c.origem === resId)) return t.props.alturaEntrada ?? 0;
      if ((idx.saida.get(t.id) ?? []).some((c) => c.destino === resId)) return t.props.alturaSaida ?? 0;
    }
    return padrao;
  };

  // Tubo ladrão: só escoa o EXCEDENTE acima do nível de acionamento (a coluna acima do lábio é a carga que empurra o transbordo — autolimitante).
  if (ladrao && Number.isFinite(ladrao.nivel)) {
    const excesso = (up.props.nivel ?? 0) - ladrao.nivel;
    if (excesso <= 1e-9) return 0; // abaixo do lábio → sem transbordo
    const q = vazaoDe(excesso * kL);
    // O transbordo para na borda: no passo, só o excedente sai (#107).
    fluxos.push({ origem: up.id, destino: down?.id ?? null, vazao: q, limite: { dhM: excesso * kL, nivela: false, tomada: ladrao.nivel } });
    ladroesAtivos.push(tubo.id);
    return q;
  }

  // Tubo com conexão a jusante que NÃO alcança um reservatório (leva a uma bomba ou consumo) não é descarga livre ao ambiente — o elemento ativo governa esse
  // fluxo. Só um tubo PENDURADO (sem conexão a jusante) descarrega ao ambiente.
  // Sem isso, o cano de sucção de uma bomba drenava a origem à toa quando ociosa.
  // Numa cadeia que termina solta (#108), a descarga é a ponta da cadeia: o tubo dela sem conexão a jusante.
  const pontaSolta = down ? undefined : pecasCadeia.find((t) => (idx.saida.get(t.id)?.length ?? 0) === 0);
  if (!down && !pontaSolta) return 0;

  // Altura em que o tubo toca cada reservatório (relativa à base). Uma tomada em altura só escoa a água ACIMA dela.
  const alturaEnt = tomadaEm(up.id, tubo.props.alturaEntrada ?? 0);
  const alturaSai = down ? tomadaEm(down.id, tubo.props.alturaSaida ?? 0) : (tubo.props.alturaSaida ?? 0);
  const nivelUp = up.props.nivel ?? 0;
  const nivelDown = down?.props.nivel ?? 0;

  const supUp = cargaM(up, kL); // elevação da superfície da origem
  const tapUp = ((up.cota ?? 0) + alturaEnt) * kL; // bocal na origem
  const supDown = down ? cargaM(down, kL) : 0; // superfície do destino (0 = ambiente)
  const tapDown = down ? ((down.cota ?? 0) + alturaSai) * kL : 0; // bocal no destino

  // Boia mecânica: fechada interrompe o fluxo (estado calculado no passo 2b: monitora o destino, fecha no máximo, abre no mínimo e mantém entre os dois).
  if (boia && !(boia.aberta ?? true)) return 0;

  // Fluxo natural origem→destino. A origem precisa ter água ACIMA do seu bocal (senão o bocal "chupa ar" e nada sai). A água descarrega no MAIOR entre a
  // superfície e o bocal do destino: um bocal alto exige mais carga para ser vencido (não dá para empurrar água acima da própria superfície da origem).
  if (nivelUp > alturaEnt + 1e-9) {
    // Sem destino, a ponta solta descarrega à atmosfera na sua própria cota: é a cota da saída que a carga precisa vencer (#90).
    const recebe = down ? Math.max(supDown, tapDown) : (pontaSolta!.cota ?? 0) * kL;
    const deltaH = supUp - recebe;
    if (deltaH > 1e-12) {
      const q = vazaoDe(deltaH);
      fluxos.push({ origem: up.id, destino: down?.id ?? null, vazao: q, limite: { dhM: deltaH, nivela: !!down && supDown >= tapDown, tomada: alturaEnt } });
      return q;
    }
  }

  // Refluxo destino→origem — simétrico, bloqueado por checkValve.
  if (!checkValve && down && nivelDown > alturaSai + 1e-9) {
    const deltaH = supDown - Math.max(supUp, tapUp);
    if (deltaH > 1e-12) {
      const q = vazaoDe(deltaH);
      fluxos.push({ origem: down.id, destino: up.id, vazao: q, limite: { dhM: deltaH, nivela: supUp >= tapUp, tomada: alturaSai } });
      return -q; // sinal indica sentido reverso na telemetria
    }
  }

  return 0;
}

/** Anota a vazão (m³/s) de um caminho nos tubos em série (telemetria/animação). */
function anotarTubos(vazoes: Record<string, number>, tubos: string[], q: number): void {
  for (const t of tubos) vazoes[t] = (vazoes[t] ?? 0) + q;
}

/**
 * Coleta os IDs dos tubos ABERTOS (não-ladrão) de uma mesma cadeia em série a partir de `tuboInicial`: tubos ligados diretamente ou por junções, sem um
 * reservatório/elemento ativo no meio. Um tubo de registro fechado ou ladrão é fronteira (quebra a cadeia) e não é incluído.
 */
export function coletarCadeiaTubos(idx: GrafoIndex, tuboInicial: string): string[] {
  const tubos = new Set<string>();
  const visitado = new Set<string>([tuboInicial]);
  const fila: string[] = [tuboInicial];
  while (fila.length > 0) {
    const id = fila.pop()!;
    const peca = idx.porId.get(id);
    if (peca && isTubo(peca)) tubos.add(id);
    const vizinhos = [
      ...(idx.entrada.get(id) ?? []).map((c) => c.origem),
      ...(idx.saida.get(id) ?? []).map((c) => c.destino),
    ];
    for (const v of vizinhos) {
      if (visitado.has(v)) continue;
      const vp = idx.porId.get(v);
      if (!vp) continue;
      // Atravessa junções (sem volume) e tubos abertos não-ladrão; para em reservatório/bomba/fonte/consumo e em tubo de registro fechado/ladrão.
      const atravessa =
        vp.tipo === 'juncao' ||
        (isTubo(vp) &&
          !vp.props.ladrao &&
          !(vp.props.registro !== undefined && !vp.props.registro.aberto));
      if (!atravessa) continue;
      visitado.add(v);
      fila.push(v);
    }
  }
  return [...tubos];
}

/**
 * Perda de carga total (m) de Hazen-Williams ao longo de uma lista de tubos em série, para a vazão `qM3` (m³/s). Usada no ponto de operação da bomba (sucção +
 * recalque) — canos em série somam suas perdas (mesma vazão).
 */
export function hfTubosM(
  idx: GrafoIndex,
  tubos: string[],
  qM3: number,
  u: Unidades,
  g: number,
  modelo: ModeloAtrito,
  muPas: number,
): number {
  const kL = metrosPorComprimento(u);
  let hf = 0;
  for (const tid of tubos) {
    const t = idx.porId.get(tid);
    if (t && isTubo(t)) {
      const lengthM = (t.props.comprimento ?? COMPRIMENTO_PADRAO_M) * kL;
      hf +=
        modelo === 'darcy-weisbach'
          ? hfDarcyWeisbachM(qM3, lengthM, t.props.diametro, t.props.rugosidade ?? RUGOSIDADE_PADRAO_MM, muPas, g)
          : hfHazenWilliamsM(qM3, lengthM, t.props.diametro / 1000, t.props.coefC ?? HW_C_PADRAO);
    }
  }
  return hf;
}

/**
 * Capacidade (m³/s) de uma lista de tubos EM SÉRIE sob a carga `deltaHm` (#89): um tubo usa a própria lei; vários somam as perdas de cada um (comprimento,
 * diâmetro e material próprios), com a velocidade de saída pela menor seção. Antes a série virava o comprimento total com o diâmetro do mais fino.
 */
export function capacidadeSerieM3(
  idx: GrafoIndex,
  tubos: string[],
  deltaHm: number,
  g: number,
  u: Unidades,
  atrito: boolean,
  modelo: ModeloAtrito,
  muPas: number,
): number {
  const ts = tubos.map((id) => idx.porId.get(id)).filter((t): t is PecaDe<'tubo'> => !!t && isTubo(t));
  if (ts.length === 0) return Infinity;
  if (ts.length === 1) {
    const t = ts[0]!;
    return vazaoGravidadeM3(
      atrito,
      areaTuboM2(t.props.diametro),
      t.props.diametro,
      (t.props.comprimento ?? COMPRIMENTO_PADRAO_M) * metrosPorComprimento(u),
      t.props.coefC ?? HW_C_PADRAO,
      deltaHm,
      g,
      { modelo, rugosidadeMM: t.props.rugosidade ?? RUGOSIDADE_PADRAO_MM, muPas },
    );
  }
  const areaMin = Math.min(...ts.map((t) => areaTuboM2(t.props.diametro)));
  return vazaoSerieM3(areaMin, deltaHm, g, atrito ? (q) => hfTubosM(idx, tubos, q, u, g, modelo, muPas) : undefined);
}

export function calcularBomba(
  idx: GrafoIndex,
  bomba: PecaDe<'bomba'>,
  g: number,
  u: Unidades,
  tempo: number,
  fluxos: FluxoResolvido[],
  vazoes: Record<string, number>,
  consumoInsuficiente: string[],
  bombasASeco: string[],
  atrito: boolean,
  modelo: ModeloAtrito,
  muPas: number,
): number {
  if (!bomba.props.ligada) return 0;

  // Fonte de sucção respeitando válvulas em série (registro/boia). Sem origem alcançável ou com o caminho fechado, a bomba não move nada.
  const upPath = idx.resolverFluxo(bomba.id, 'up');
  if (!upPath.res || !upPath.aberto) return 0;
  const up = upPath.res;
  // Origem sem água ACIMA do bocal de sucção com a bomba ligada = RODANDO A SECO (#92: o bocal alto "chupa ar" antes de o tanque esvaziar). Não move nada
  // (evita vazão fantasma) e sinaliza o alerta/log — a proteção fica a cargo da boia reversa.
  if (reservatorioVazio(up) || (up.props.nivel ?? 0) <= tomadaNoReservatorio(idx, upPath.tubos, up.id) + 1e-9) {
    bombasASeco.push(bomba.id);
    return 0;
  }
  const kL = metrosPorComprimento(u);
  const hUp = cargaM(up, kL);

  void g; // a bomba é forçada (não usa Torricelli); g mantém a assinatura uniforme

  // Uma bomba pode alimentar múltiplas saídas: reservatórios (recalque) ou pontos de CONSUMO (ex.: bomba de incêndio → hidrantes). A vazão nominal é
  // dividida só entre as saídas ABERTAS. Uma saída para consumo só conta se o consumo estiver aberto e com demanda > 0 — por isso "consumo 0 = a bomba não
  // empurra nada". Empurrar para um reservatório cheio é permitido (transborda).
  const demandaDe = (cons: PecaDe<'consumo'>): number =>
    cons.props.aberto === false ? 0 : valorNoTempo(cons.props.gerador, tempo);

  const abertas = (idx.saida.get(bomba.id) ?? [])
    .map((c) => ({ c, dp: idx.resolverFluxo(c.destino, 'down') }))
    .filter((x) => {
      if (!x.dp.aberto) return false;
      if (x.dp.res) return true; // reservatório sempre aceita
      if (x.dp.consumo) return demandaDe(x.dp.consumo) > 0; // consumo só com demanda
      return false;
    });
  const m = abertas.length;
  if (m === 0) return 0; // nenhuma saída aberta/demandada → bomba não move nada

  // Uma bomba, UMA curva (#88): cada saída recebe a fração `s` da curva (base·s, k·s), com `s` = a parcela da saída sobre a vazão nominal (`vazaoAlocada`,
  // ou Qn/m). Assim a altura de fechamento é a mesma em toda saída — antes cada saída usava o k cheio sobre a parcela, e ela caía para Hn/m.
  const curva = curvaBomba(bomba.props);
  const parcelas = abertas.map(({ c }) => c.vazaoAlocada ?? bomba.props.vazaoNominal / m);
  const saidas: { dp: (typeof abertas)[number]['dp']; destino: string | null; q: number }[] = [];
  for (const [i, { dp }] of abertas.entries()) {
    const base = parcelas[i]!;
    const s = bomba.props.vazaoNominal > 0 ? base / bomba.props.vazaoNominal : 0;
    let qUser: number;
    let destino: string | null;
    if (dp.res) {
      // Carga estática (m) a vencer nesta saída: a superfície do destino ou, com o bocal de recalque acima dela, o próprio bocal (#92).
      const bocalM = ((dp.res.cota ?? 0) + tomadaNoReservatorio(idx, dp.tubos, dp.res.id)) * kL;
      const liftM = Math.max(cargaM(dp.res, kL), bocalM) - hUp;
      const baseS = curva.base * s;
      const kEff = curva.k * s;
      // Com o atrito ligado, a vazão é o PONTO DE OPERAÇÃO (curva da bomba ∩ curva do sistema): a perda de carga de sucção + recalque reduz a entrega. Sem
      // atrito, só a altura estática conta (comportamento de sempre).
      qUser = atrito
        ? vazaoBombaOperacao(baseS, kEff, liftM, (x) => hfTubosM(idx, [...upPath.tubos, ...dp.tubos], vazaoParaM3(x, u), u, g, modelo, muPas))
        : baseS - kEff * liftM;
      destino = dp.res.id;
    } else {
      // Saída para consumo: a bomba entrega a MENOR entre a sua vazão (parcela) e a demanda. Se a demanda excede a vazão da bomba, ela não acompanha →
      // alerta de déficit no consumo (não é erro; a bomba entrega o que dá).
      const cons = dp.consumo!;
      const demanda = demandaDe(cons);
      qUser = Math.min(base, demanda);
      destino = null; // consumo descarta a água (dreno para o ambiente)
      if (demanda > base + 1e-9) consumoInsuficiente.push(cons.id);
    }
    saidas.push({ dp, destino, q: vazaoParaM3(Math.max(0, qUser), u) }); // bomba não gera vazão negativa
  }
  // Teto da bomba (#99): a soma das saídas não passa da vazão máxima; acima dela, cada saída é reduzida na mesma proporção.
  const soma = saidas.reduce((s, x) => s + x.q, 0);
  const tetoM3 = bomba.props.vazaoMaxima !== undefined ? vazaoParaM3(bomba.props.vazaoMaxima, u) : Infinity;
  const fator = soma > tetoM3 && soma > 0 ? tetoM3 / soma : 1;
  let total = 0;
  for (const { dp, destino, q: q0 } of saidas) {
    const q = q0 * fator;
    if (q > 0) {
      fluxos.push({ origem: up.id, destino, vazao: q });
      anotarTubos(vazoes, dp.tubos, q); // canos desta saída
      total += q;
    }
  }
  if (total > 0) anotarTubos(vazoes, upPath.tubos, total); // canos de sucção
  return total;
}

/**
 * Escoamento por gravidade através de uma bomba PARADA (#91): sucção e recalque formam UM caminho em série entre os dois reservatórios. A bomba parada é
 * uma resistência — a mesma curva sem a altura de fechamento: perde `Q/k` metros (`k` = a inclinação da curva, m³/s por m; bomba ideal, k = 0, não resiste).
 * Ligada, a curva soma a altura de fechamento, então ligar nunca reduz a vazão. O sentido segue a diferença de carga; o refluxo (do recalque para a sucção,
 * com o rotor girando ao contrário) exige o bocal de recalque submerso e a bomba sem `retencao`. Uma origem só fornece acima do seu bocal, e a água chega ao
 * maior entre a superfície e o bocal do destino. Simplificação: os tubos não guardam volume, então a água do próprio tubo de recalque, que voltaria até ele
 * esvaziar, não aparece como um transiente. Retorna a vazão com sinal (+ = sucção→recalque) e anota os tubos.
 */
export function calcularPassagemBomba(
  idx: GrafoIndex,
  bomba: PecaDe<'bomba'>,
  g: number,
  u: Unidades,
  fluxos: FluxoResolvido[],
  vazoes: Record<string, number>,
  refluxos: string[],
  atrito: boolean,
  modelo: ModeloAtrito,
  muPas: number,
): number {
  const suc = idx.resolverFluxo(bomba.id, 'up');
  const rec = idx.resolverFluxo(bomba.id, 'down');
  const tubos = [...suc.tubos, ...rec.tubos];
  // Os tubos da linha são da bomba: o laço de gravidade não os resolve (0 quando nada passa).
  const anotar = (q: number): void => {
    for (const t of tubos) {
      vazoes[t] = q;
      if (q < -1e-9) refluxos.push(t);
    }
  };
  if (!suc.res || !rec.res || !suc.aberto || !rec.aberto || tubos.some((t) => vazoes[t] !== undefined)) {
    for (const t of tubos) if (vazoes[t] === undefined) vazoes[t] = 0;
    return 0;
  }
  const kL = metrosPorComprimento(u);
  const up = suc.res;
  const down = rec.res;
  const tapUp = tomadaNoReservatorio(idx, tubos, up.id);
  const tapDown = tomadaNoReservatorio(idx, tubos, down.id);
  const supUp = cargaM(up, kL);
  const supDown = cargaM(down, kL);
  const bocalUp = ((up.cota ?? 0) + tapUp) * kL;
  const bocalDown = ((down.cota ?? 0) + tapDown) * kL;
  const curva = curvaBomba(bomba.props);
  const kM3 = vazaoParaM3(curva.k, u); // m³/s por m
  const areas = tubos.map((id) => areaTuboM2((idx.porId.get(id) as PecaDe<'tubo'>).props.diametro));
  const areaMin = areas.length ? Math.min(...areas) : Infinity;
  const vazaoDe = (dh: number): number => {
    if (!Number.isFinite(areaMin)) return 0; // bomba ligada direto aos dois reservatórios, sem tubo: sem seção para a lei de vazão
    const perda = (q: number): number => (kM3 > 0 ? q / kM3 : 0) + (atrito ? hfTubosM(idx, tubos, q, u, g, modelo, muPas) : 0);
    return vazaoSerieM3(areaMin, dh, g, kM3 > 0 || atrito ? perda : undefined);
  };
  let q = 0;
  if ((up.props.nivel ?? 0) > tapUp + 1e-9 && supUp - Math.max(supDown, bocalDown) > 1e-12) {
    const dh = supUp - Math.max(supDown, bocalDown);
    q = vazaoDe(dh);
    if (q > 0) fluxos.push({ origem: up.id, destino: down.id, vazao: q, limite: { dhM: dh, nivela: supDown >= bocalDown, tomada: tapUp } });
  } else if (!bomba.props.retencao && (down.props.nivel ?? 0) > tapDown + 1e-9 && supDown - Math.max(supUp, bocalUp) > 1e-12) {
    const dh = supDown - Math.max(supUp, bocalUp);
    const qr = vazaoDe(dh);
    if (qr > 0) {
      fluxos.push({ origem: down.id, destino: up.id, vazao: qr, limite: { dhM: dh, nivela: supUp >= bocalUp, tomada: tapDown } });
      q = -qr;
    }
  }
  anotar(q);
  return q;
}

/**
 * Altura do bocal (relativa à base, unidade do usuário) pelo qual um caminho de `tubos` toca o reservatório `resId`: `alturaEntrada` do tubo que sai dele,
 * `alturaSaida` do que chega nele; 0 (fundo) quando nenhum tubo do caminho o toca (peça ligada direto no reservatório).
 */
export function tomadaNoReservatorio(idx: GrafoIndex, tubos: readonly string[], resId: string): number {
  for (const id of tubos) {
    const t = idx.porId.get(id) as PecaDe<'tubo'>;
    if ((idx.entrada.get(id) ?? []).some((c) => c.origem === resId)) return t.props.alturaEntrada ?? 0;
    if ((idx.saida.get(id) ?? []).some((c) => c.destino === resId)) return t.props.alturaSaida ?? 0;
  }
  return 0;
}

/**
 * Os tubos de uma cadeia em série na ordem do escoamento, a partir do que toca o reservatório `origemId` (#108). Tubos que não se alcançam por essa
 * caminhada vão ao fim, na ordem recebida.
 */
export function ordenarCadeiaDesde(idx: GrafoIndex, cadeia: readonly string[], origemId: string): string[] {
  const resto = new Set(cadeia);
  const ordem: string[] = [];
  let prev = origemId;
  let cur = cadeia.find((id) => (idx.entrada.get(id) ?? []).some((c) => c.origem === origemId) || (idx.saida.get(id) ?? []).some((c) => c.destino === origemId));
  while (cur && resto.has(cur)) {
    ordem.push(cur);
    resto.delete(cur);
    const viz: string[] = [...(idx.entrada.get(cur) ?? []).map((c) => c.origem), ...(idx.saida.get(cur) ?? []).map((c) => c.destino)];
    const prox = viz.find((v) => v !== prev && resto.has(v));
    prev = cur;
    cur = prox;
  }
  return [...ordem, ...resto];
}

/** Diâmetro padrão do orifício de descarga da válvula de alívio (mm). */
const DIAMETRO_ALIVIO_PADRAO_MM = 25;

/**
 * Válvula de alívio: descarrega ao ambiente quando a pressão local (coluna
 * acima da própria `cota`) passa do setpoint `pressaoAbertura`. A vazão é a do
 * orifício (Torricelli) sobre o EXCEDENTE de carga acima do setpoint — ou seja,
 * autolimitante: drena o reservatório de origem até a pressão voltar ao setpoint.
 * Limitada também pela capacidade do cano de alimentação (se houver). Reivindica
 * os tubos do caminho (como o consumo) para que não sejam tratados como dreno livre.
 */
export function calcularAlivio(
  idx: GrafoIndex,
  valvula: PecaDe<'alivio'>,
  g: number,
  u: Unidades,
  fluxos: FluxoResolvido[],
  vazoes: Record<string, number>,
  aliviosAtivos: string[],
  atrito: boolean,
  modelo: ModeloAtrito,
  muPas: number,
): number {
  const cp = idx.resolverFluxo(valvula.id, 'up');
  const reivindicar = (q: number): void => {
    if (cp.tubos.length > 0) anotarTubos(vazoes, cp.tubos, q);
  };
  if (!cp.res) return 0; // sem reservatório de origem → nada a aliviar
  if (!cp.aberto || reservatorioVazio(cp.res)) {
    reivindicar(0);
    return 0;
  }
  const kL = metrosPorComprimento(u);
  // Pressão local = coluna d'água acima da cota da válvula.
  const headM = cargaM(cp.res, kL) - (valvula.cota ?? 0) * kL;
  const setpoint = valvula.props.pressaoAbertura;
  if (pressaoHidrostaticaKPa(headM, g) <= setpoint) {
    reivindicar(0); // pressão abaixo do setpoint → válvula fechada
    return 0;
  }
  // Aberta: descarrega o excedente de carga acima da altura do setpoint.
  const excessoM = headM - colunaPressaoM(setpoint, g);
  if (excessoM <= 1e-9) {
    reivindicar(0);
    return 0;
  }
  const diamOrificio = valvula.props.diametro ?? DIAMETRO_ALIVIO_PADRAO_MM;
  let q = areaTuboM2(diamOrificio) * Math.sqrt(2 * g * excessoM); // Torricelli pelo orifício
  // Cano de alimentação também estrangula (como no consumo), em série (#89).
  if (cp.tubos.length > 0) q = Math.min(q, capacidadeSerieM3(idx, cp.tubos, excessoM, g, u, atrito, modelo, muPas));
  reivindicar(q);
  if (q > 0) {
    fluxos.push({ origem: cp.res.id, destino: null, vazao: q });
    aliviosAtivos.push(valvula.id);
  }
  return q;
}

export function calcularFonte(
  idx: GrafoIndex,
  fonte: PecaDe<'fonte'>,
  u: Unidades,
  tempo: number,
  fluxos: FluxoResolvido[],
  vazoes: Record<string, number>,
  conexoesResolvidas: ReadonlySet<string> = new Set(),
): number {
  const saidas = idx.saida.get(fonte.id) ?? [];
  if (saidas.length === 0) return 0;

  // Vazão de abastecimento no instante (perfil no tempo; 'fixo' = constante).
  const vazaoFonte = valorNoTempo(fonte.props.gerador, tempo);

  let total = 0;
  for (const c of saidas) {
    if (conexoesResolvidas.has(c.id)) continue; // saída que entra numa rede de junções: já resolvida lá
    // Caminho fechado (registro OU boia de um tubo em série) → não abastece.
    const dp = idx.resolverFluxo(c.destino, 'down');
    if (!dp.res || !dp.aberto) continue;
    const down = dp.res;
    // Múltiplos destinos: usa vazaoAlocada; destino único usa a vazão da fonte.
    const qAlvo =
      saidas.length > 1
        ? (c.vazaoAlocada ?? 0)
        : (c.vazaoAlocada ?? vazaoFonte);

    // Boia da própria fonte: fecha quando o destino está cheio.
    let qUser = qAlvo;
    if (fonte.props.boia) {
      const aberta = boiaAberta(fonte.props.boia, down.props.nivel ?? 0, true);
      if (!aberta) qUser = 0;
    }
    const q = vazaoParaM3(Math.max(0, qUser), u);
    if (q > 0) {
      fluxos.push({ origem: null, destino: down.id, vazao: q });
      anotarTubos(vazoes, dp.tubos, q); // canos entre a fonte e o destino
      total += q;
    }
  }
  return total;
}

export function calcularConsumo(
  idx: GrafoIndex,
  consumo: PecaDe<'consumo'>,
  g: number,
  u: Unidades,
  tempo: number,
  fluxos: FluxoResolvido[],
  vazoes: Record<string, number>,
  atrito: boolean,
  modelo: ModeloAtrito,
  muPas: number,
): number {
  const cp = idx.resolverFluxo(consumo.id, 'up');
  // REIVINDICA os canos do caminho do consumo (mesmo com demanda 0, consumo fechado ou caminho bloqueado). Sem isso, o cano ficaria "sem dono" e o
  // calcularTubo o trataria como ralo para o ambiente, drenando o reservatório na vazão cheia da gravidade e ignorando a demanda do consumo. É QUEM o
  // consumo consome que sai — nada mais.
  const reivindicar = (q: number): void => {
    if (cp.tubos.length > 0) anotarTubos(vazoes, cp.tubos, q);
  };

  if (!cp.res) return 0; // sem reservatório de origem → nada a drenar
  if (consumo.props.aberto === false || !cp.aberto || reservatorioVazio(cp.res)) {
    reivindicar(0); // fechado, caminho bloqueado ou origem vazia → sem fluxo
    return 0;
  }
  const up = cp.res;
  const kL = metrosPorComprimento(u);
  // O consumo só retira a água acima do bocal por onde o caminho sai do reservatório (#108), como um tubo.
  const tomada = tomadaNoReservatorio(idx, cp.tubos, up.id);
  if ((up.props.nivel ?? 0) <= tomada + 1e-9) {
    reivindicar(0);
    return 0;
  }

  let q = vazaoParaM3(valorNoTempo(consumo.props.gerador, tempo), u);
  // Carga do reservatório até a saída, que está à pressão atmosférica na COTA do consumo (#90): um consumo acima da superfície não recebe nada.
  const headM = cargaM(up, kL) - (consumo.cota ?? 0) * kL;
  if (headM <= 0) q = 0;
  // Realismo: a saída é limitada pela CAPACIDADE dos canos do caminho, em série (#89): a carga é uma só, e as perdas de cada cano se somam.
  else if (cp.tubos.length > 0) q = Math.min(q, capacidadeSerieM3(idx, cp.tubos, headM, g, u, atrito, modelo, muPas));
  reivindicar(q); // canos entre o reservatório e o consumo (0 se demanda 0)
  if (q > 0) {
    // No passo, a origem não desce abaixo do bocal nem da cota da saída (#108).
    fluxos.push({ origem: up.id, destino: null, vazao: q, limite: { dhM: headM, nivela: false, tomada } });
  }
  return q;
}

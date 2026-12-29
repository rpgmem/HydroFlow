/**
 * Oráculo EPANET (#111): redes pequenas resolvidas pelo HydroFlow e pelo EPANET 2.2 (epanet-js, MIT), com Darcy-Weisbach. O HydroFlow perde a carga de
 * velocidade uma vez por run (na menor seção, entre dois nós); no EPANET isso é uma perda localizada K = 1 no tubo mais estreito de cada run. A viscosidade
 * do EPANET é relativa a 1,1e-5 ft²/s; usa-se a mesma da água a 20 °C do motor.
 */
import { describe, expect, it } from 'vitest';
import { Project, Workspace, LinkProperty } from 'epanet-js';
import { tick } from './simulador';
import { criarConexao, projetoVazio } from '../domain/factory';
import { muAgua, DENSIDADE_AGUA_KGM3 } from './fisica';
import type { Peca, ProjetoSimulacao } from '../domain/types';

interface Tubo {
  id: string;
  de: string;
  para: string;
  L: number;
  D: number;
  /** Recebe a perda de velocidade (K = 1) no EPANET: o tubo mais estreito do run. */
  saida: boolean;
}
interface Rede {
  reservatorios: Record<string, number>; // carga (m)
  juncoes: string[];
  tubos: Tubo[];
}

const EPS_MM = 0.05;
const NU = muAgua(20) / DENSIDADE_AGUA_KGM3; // m²/s
const NU_REF_EPANET = 1.1e-5 * 0.09290304; // 1,1e-5 ft²/s em m²/s

const ws = new Workspace();

async function epanet(r: Rede): Promise<Record<string, number>> {
  await ws.loadModule();
  const inp = [
    '[TITLE]',
    'oraculo',
    '[JUNCTIONS]',
    ...r.juncoes.map((j) => `${j} 0 0`),
    '[RESERVOIRS]',
    ...Object.entries(r.reservatorios).map(([id, h]) => `${id} ${h}`),
    '[PIPES]',
    ...r.tubos.map((t) => `${t.id} ${t.de} ${t.para} ${t.L} ${t.D} ${EPS_MM} ${t.saida ? 1 : 0} Open`),
    '[OPTIONS]',
    'Units CMS',
    'Headloss D-W',
    `Viscosity ${NU / NU_REF_EPANET}`,
    'Accuracy 0.0000001',
    'Trials 200',
    '[END]',
    '',
  ].join('\n');
  ws.writeFile('net.inp', inp);
  const m = new Project(ws);
  m.open('net.inp', 'r.rpt', 'o.bin');
  m.solveH();
  const q: Record<string, number> = {};
  for (const t of r.tubos) q[t.id] = Math.abs(m.getLinkValue(m.getLinkIndex(t.id), LinkProperty.Flow));
  m.close();
  return q;
}

function hydroflow(r: Rede): Record<string, number> {
  // Reservatórios enormes com 1 m de água: a carga é a de referência, e o nível acima do fundo deixa todos fornecerem.
  const pecas: Peca[] = [
    ...Object.entries(r.reservatorios).map(
      ([id, h]): Peca => ({ id, tipo: 'reservatorio', x: 0, y: 0, cota: h - 1, props: { formato: 'retangular', largura: 1000, comprimento: 1000, alturaMaxima: 10, nivel: 1 } }),
    ),
    ...r.juncoes.map((id): Peca => ({ id, tipo: 'juncao', x: 0, y: 0, props: {} })),
    ...r.tubos.map((t): Peca => ({ id: t.id, tipo: 'tubo', x: 0, y: 0, props: { diametro: t.D, comprimento: t.L, rugosidade: EPS_MM } })),
  ];
  const conexoes = r.tubos.flatMap((t) => [criarConexao(t.de, t.id), criarConexao(t.id, t.para)]);
  const p: ProjetoSimulacao = {
    ...projetoVazio(),
    unidades: { volume: 'm3', comprimento: 'm' },
    pecas,
    conexoes,
  } as ProjetoSimulacao;
  p.configuracaoSimulacao = { ...p.configuracaoSimulacao, atrito: true, modeloAtrito: 'darcy-weisbach', temperaturaC: 20 };
  const res = tick(p);
  const q: Record<string, number> = {};
  for (const t of r.tubos) q[t.id] = Math.abs(res.vazoes[t.id] ?? 0);
  return q;
}

const tubo = (id: string, de: string, para: string, L: number, D: number, saida = true): Tubo => ({ id, de, para, L, D, saida });

const REDES: Record<string, Rede> = {
  'um tubo entre dois reservatórios': { reservatorios: { A: 12, B: 0 }, juncoes: [], tubos: [tubo('p1', 'A', 'B', 100, 100)] },
  'bifurcação em Y': {
    reservatorios: { A: 20, B: 5, C: 0 },
    juncoes: ['J'],
    tubos: [tubo('p1', 'A', 'J', 200, 150), tubo('p2', 'J', 'B', 150, 100), tubo('p3', 'J', 'C', 300, 80)],
  },
  'dois nós e uma junção de passagem': {
    reservatorios: { A: 30, B: 10, C: 0, D: 5 },
    juncoes: ['J1', 'J2', 'Jp'],
    tubos: [
      tubo('p1', 'A', 'J1', 300, 150),
      tubo('p2', 'J1', 'J2', 200, 100),
      tubo('p3', 'J1', 'Jp', 250, 100, false), // run p3 + p4: a perda de velocidade fica no mais estreito
      tubo('p4', 'Jp', 'C', 100, 80),
      tubo('p5', 'J2', 'B', 150, 100),
      tubo('p6', 'J2', 'D', 200, 80),
    ],
  },
  'malha com um anel': {
    reservatorios: { A: 25, B: 0, C: 8 },
    juncoes: ['J1', 'J2', 'J3'],
    tubos: [
      tubo('p1', 'A', 'J1', 100, 150),
      tubo('p2', 'J1', 'J2', 150, 100),
      tubo('p3', 'J1', 'J3', 200, 100),
      tubo('p4', 'J2', 'J3', 120, 80),
      tubo('p5', 'J3', 'B', 180, 100),
      tubo('p6', 'J2', 'C', 160, 80),
    ],
  },
};

describe('oráculo EPANET (Darcy-Weisbach)', () => {
  for (const [nome, rede] of Object.entries(REDES)) {
    it(nome, async () => {
      const ref = await epanet(rede);
      const hf = hydroflow(rede);
      for (const t of rede.tubos) {
        expect(ref[t.id]!).toBeGreaterThan(1e-4);
        expect(Math.abs(hf[t.id]! - ref[t.id]!) / ref[t.id]!, `${t.id}: HydroFlow ${hf[t.id]} × EPANET ${ref[t.id]}`).toBeLessThan(0.002);
      }
    });
  }
});

import { describe, it, expect } from 'vitest';
import { CATALOGO_BOMBAS, GRUPOS_BOMBA, alturaFechamentoDaFaixa, modeloBombaPorId, vazaoMaximaDaFaixa } from './bombasCatalogo';
import { curvaBomba } from '../engine/hidraulica';

describe('catálogo de bombas', () => {
  it('tem ids únicos', () => {
    const ids = CATALOGO_BOMBAS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('tem os dois grupos e todo modelo pertence a um deles', () => {
    for (const m of CATALOGO_BOMBAS) expect(GRUPOS_BOMBA).toContain(m.grupo);
    expect(CATALOGO_BOMBAS.some((m) => m.grupo === 'superficie')).toBe(true);
    expect(CATALOGO_BOMBAS.some((m) => m.grupo === 'submergivel')).toBe(true);
  });

  it('guarda a vazão nominal já em SI (m³/h ÷ 3600)', () => {
    const centr1cv = modeloBombaPorId('sup-centr-1-0');
    expect(centr1cv).toBeDefined();
    expect(centr1cv!.vazaoNominal).toBeCloseTo(8.0 / 3600, 9); // 8 m³/h
    expect(centr1cv!.alturaNominal).toBe(18);
  });

  it('submergíveis usam NPSH 0,30 m (operar afogadas)', () => {
    const subs = CATALOGO_BOMBAS.filter((m) => m.grupo === 'submergivel');
    expect(subs.length).toBeGreaterThan(0);
    expect(subs.every((m) => m.npshRequerido === 0.3)).toBe(true);
  });

  it('a injetora não tem NPSH (N/A)', () => {
    expect(modeloBombaPorId('sup-injet-1-0')!.npshRequerido).toBeUndefined();
  });

  it('deriva a potência em W da CV (1 CV = 735,49875 W)', () => {
    expect(modeloBombaPorId('sup-centr-1-0')!.potenciaW).toBe(735); // 1,0 CV
    expect(modeloBombaPorId('sup-perif-0-25')!.potenciaW).toBe(184); // 0,25 CV → 183,9 ≈ 184
    expect(modeloBombaPorId('sup-centr-10')!.potenciaW).toBe(7355); // 10,0 CV
  });

  it('o rótulo é "{Tipo} {Potência} CV"', () => {
    for (const m of CATALOGO_BOMBAS) {
      expect(m.nome).toBe(`${m.tipo} ${m.potenciaCV} CV`);
    }
  });

  it('modeloBombaPorId retorna undefined para id ausente/desconhecido', () => {
    expect(modeloBombaPorId(undefined)).toBeUndefined();
    expect(modeloBombaPorId('nao-existe')).toBeUndefined();
  });
});

describe('curva do catálogo pela faixa de operação (#88)', () => {
  it('a altura de fechamento é onde a reta dos extremos da faixa zera', () => {
    // 4 m³/h @ 28 m e 12 m³/h @ 5 m: k = 8/23 m³/h por m → zera em 28 + 4·23/8 = 39,5 m.
    expect(alturaFechamentoDaFaixa('4,0 a 12,0 m³/h @ 28 a 5 m')).toBeCloseTo(39.5, 9);
    expect(alturaFechamentoDaFaixa('texto livre')).toBeUndefined();
  });

  it('todo modelo tem a faixa legível e o fechamento acima da altura nominal', () => {
    for (const m of CATALOGO_BOMBAS) {
      expect(alturaFechamentoDaFaixa(m.faixa), m.id).toBeDefined();
      expect(m.alturaFechamento, m.id).toBeGreaterThan(m.alturaNominal);
    }
  });

  it('a curva de todo modelo passa pelo ponto nominal e fica a até 20% dos extremos da faixa', () => {
    for (const m of CATALOGO_BOMBAS) {
      const c = curvaBomba(m);
      const q = (h: number): number => (c.base - c.k * h) * 3600; // m³/h
      expect(q(m.alturaNominal), m.id).toBeCloseTo(m.vazaoNominal * 3600, 9);
      const [qa, qb, ha, hb] = /^([\d,]+) a ([\d,]+) m³\/h @ ([\d,]+) a ([\d,]+) m$/
        .exec(m.faixa)!
        .slice(1)
        .map((x) => parseFloat(x!.replace(',', '.'))) as [number, number, number, number];
      expect(Math.abs(q(ha) - qa) / qa, `${m.id} @${ha} m`).toBeLessThan(0.2);
      expect(Math.abs(q(hb) - qb) / qb, `${m.id} @${hb} m`).toBeLessThan(0.2);
    }
  });
});

describe('vazão máxima do catálogo (#99)', () => {
  it('é o extremo de maior vazão da faixa, e cobre a vazão nominal', () => {
    expect(vazaoMaximaDaFaixa('8 a 22 m³/h @ 75 a 35 m')).toBeCloseTo(22 / 3600, 12);
    expect(vazaoMaximaDaFaixa('formato livre')).toBeUndefined();
    for (const m of CATALOGO_BOMBAS) expect(m.vazaoMaxima).toBeGreaterThanOrEqual(m.vazaoNominal);
  });
});

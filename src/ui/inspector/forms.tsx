/**
 * Formulários do inspetor por tipo de peça (reservatório, tubo, bomba, fonte, consumo, sensor, junção). Extraídos de Inspector.tsx para enxugá-lo — cada um
 * edita as props do seu tipo; os blocos compartilhados vêm de `campos.tsx`.
 */
import {
  isBomba,
  isQuadro,
  isSensor,
  operadoresDoCanal,
  sensoresDoCanal,
  type CanalQuadro,
  type NivelControle,
  type Peca,
  type ProjetoSimulacao,
  type PropsBomba,
  type PropsConsumo,
  type PropsFonte,
  type PropsJuncao,
  type PropsQuadro,
  type PropsReservatorio,
  type PropsSensor,
  type PropsTubo,
  type PropsAlivio,
  type Unidades,
} from '../../domain/types';
import { Trans, useTranslation } from 'react-i18next';
import { vazaoDeM3, vazaoMaxRecomendadaM3, velocidadeTuboMs, volumeMaximoM3 } from '../../engine/geometria';
import { labelVolume, m3PorVolume, UNIDADES_CANONICAS, exibirPressao, labelPressao, exibirComprimento, exibirVazao } from '../../domain/unidades';
import { COMPRIMENTO_PADRAO_M } from '../../engine/hidraulica';
import { pressaoHidrostaticaKPa, reynolds, regimeReynolds, muAgua, sobrepressaoGolpeKPa, celeridadeGolpeMs, ATENUACAO_GOLPE_LENTO } from '../../engine/fisica';
import { CATALOGO_TUBOS, CATEGORIAS_TUBO, bitolaPorDn, rotuloBitola } from '../../domain/tubosCatalogo';
import { MATERIAIS_TUBO, ORDEM_MATERIAIS } from '../../domain/materiais';
import { CATALOGO_BOMBAS, GRUPOS_BOMBA, modeloBombaPorId } from '../../domain/bombasCatalogo';
import { fmtNumero } from '../../i18n';
import type { Acao } from '../../state/store';
import { useState } from 'react';
import { Avancado, Num, type Upd, type UniLabel } from './campos';
import { Switch } from '../Switch';
import { GeradorForm } from './GeradorForm';

const nomePeca = (p: Peca): string => (p.rotulo && p.rotulo.trim() ? p.rotulo : p.id);

// Paleta de cores dos membros do quadro (boias/sensores e bombas). Tons vivos e
// distinguíveis; reciclada ciclicamente se houver mais membros que cores.
const CORES_MEMBRO = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316'];

/** Quadro de comandos de que a bomba `id` é membro (via canal), ou null. */
function quadroDaBomba(projeto: ProjetoSimulacao, id: string): Peca | null {
  return projeto.pecas.find((p) => isQuadro(p) && p.props.canais.some((c) => c.bomba === id)) ?? null;
}
/** Quadro de comandos de que o sensor `id` é membro (via `sensores`), ou null. */
function quadroDoSensor(projeto: ProjetoSimulacao, id: string): Peca | null {
  return projeto.pecas.find((p) => isQuadro(p) && (p.props.sensores ?? []).includes(id)) ?? null;
}

export function ReservatorioForm({
  props,
  emExecucao,
  upd,
  u,
  unidades,
}: {
  props: PropsReservatorio;
  emExecucao: boolean;
  upd: Upd;
  u: UniLabel;
  unidades: Unidades;
}) {
  const { t, i18n } = useTranslation();
  // Capacidade (litragem) derivada da geometria informada (raio/lados × altura máxima), na unidade de volume do usuário. Só informativo — atualiza sozinho.
  // props em SI → volume em m³ (unidade canônica) e depois exibido na unidade do usuário.
  const capacidade = volumeMaximoM3(props, UNIDADES_CANONICAS) / m3PorVolume(unidades);
  const nivelAtual = volumeMaximoM3({ ...props, alturaMaxima: props.nivel ?? 0 }, UNIDADES_CANONICAS) / m3PorVolume(unidades);
  const fmt = (n: number): string => fmtNumero(n, i18n.language, { maximumFractionDigits: 0 });
  return (
    <>
      {/* Geometria (formato/raio/altura/nível) é estrutural → só na edição; na
          execução ficam as leituras (capacidade atual e pressão na base). */}
      {!emExecucao && (
        <>
          <div className="field">
            <label>{t('form.formato')}</label>
            <select
              value={props.formato}
              aria-label={t('form.formato')}
              onChange={(e) => upd({ formato: e.target.value })}
            >
              <option value="cilindro">{t('form.cilindro')}</option>
              <option value="retangular">{t('form.retangular')}</option>
            </select>
          </div>
          {props.formato === 'cilindro' ? (
            <Num label={t('form.raio')} unidade={u.comp} unidades={unidades} dim="comp" value={props.raio} onChange={(v) => upd({ raio: v })} />
          ) : (
            <>
              <Num label={t('form.largura')} unidade={u.comp} unidades={unidades} dim="comp" value={props.largura} onChange={(v) => upd({ largura: v })} />
              <Num label={t('form.comprimento')} unidade={u.comp} unidades={unidades} dim="comp" value={props.comprimento} onChange={(v) => upd({ comprimento: v })} />
            </>
          )}
          <Num label={t('form.alturaMaxima')} unidade={u.comp} unidades={unidades} dim="comp" value={props.alturaMaxima} onChange={(v) => upd({ alturaMaxima: v })} />
          <Num label={t('form.nivelAtual')} unidade={u.comp} unidades={unidades} dim="comp" value={props.nivel} onChange={(v) => upd({ nivel: v })} />
        </>
      )}
      {capacidade > 0 && (
        <p className="telemetry" style={{ marginTop: -4 }}>
          <Trans
            i18nKey="form.capacidade"
            values={{ cap: fmt(capacidade), atual: fmt(nivelAtual), unidade: labelVolume(unidades) }}
            components={{ 1: <strong /> }}
          />
        </p>
      )}
      {/* Pressão estática na base (Teorema de Stevin): P = ρ·g·nível. Só leitura. */}
      <p className="telemetry" style={{ marginTop: -4 }}>
        <Trans
          i18nKey="form.pressaoBase"
          values={{
            p: exibirPressao(pressaoHidrostaticaKPa(props.nivel ?? 0), unidades).toFixed(1),
            unidade: labelPressao(unidades),
          }}
          components={{ 1: <strong /> }}
        />
      </p>
    </>
  );
}

export function TuboForm({
  props,
  emExecucao,
  upd,
  u,
  unidades,
  atrito,
  modeloAtrito,
  velRef,
  vazao,
  temperaturaC,
  limiteGolpeKPa,
  golpeAbrupto,
  desnivelM,
}: {
  props: PropsTubo;
  emExecucao: boolean;
  upd: Upd;
  u: UniLabel;
  unidades: Unidades;
  atrito: boolean;
  modeloAtrito: 'hazen-williams' | 'darcy-weisbach';
  velRef: number;
  /** Vazão corrente do tubo (SI, m³/s) — só na execução; para o Reynolds. */
  vazao?: number;
  /** Temperatura da água (°C) — para a viscosidade no Reynolds. */
  temperaturaC: number;
  /** Teto global de pressão do golpe de aríete (kPa) — fallback do `pressaoNominal`. */
  limiteGolpeKPa: number;
  /** Tubo em linha de bomba (parada abrupta = golpe cheio)? Senão, fechamento lento (atenuado). */
  golpeAbrupto?: boolean;
  /** Desnível vertical (m, SI) entre as pontas do tubo, quando conhecido (reservatório/bomba). */
  desnivelM?: number;
}) {
  const { t, i18n } = useTranslation();
  const temBoia = props.boia !== undefined;
  const temLadrao = props.ladrao !== undefined;
  // Vazão máxima recomendada = área × velocidade de referência (configurável em ⚙ Opções, padrão 3 m/s). Acima disso o tubo é sinalizado na simulação.
  const vazaoMaxRec =
    props.diametro > 0 ? vazaoDeM3(vazaoMaxRecomendadaM3(props.diametro, velRef), unidades) : 0;
  // Número de Reynolds (só na execução, com fluxo): Re = ρ·v·D/μ(T).
  const vMs = vazao !== undefined && props.diametro > 0 ? velocidadeTuboMs(vazao, props.diametro) : 0;
  const re = emExecucao && vMs > 1e-6 ? reynolds(vMs, props.diametro, muAgua(temperaturaC)) : null;
  // Golpe de aríete: sobrepressão de Joukowsky numa parada súbita e o teto vigente.
  const surgeKPa = emExecucao && vMs > 1e-6 ? sobrepressaoGolpeKPa(vMs, celeridadeGolpeMs(props.material)) : null;
  const tetoGolpe = props.pressaoNominal ?? limiteGolpeKPa;
  // Fechamento abrupto só em linha de bomba; senão o surto é atenuado (registro/boia/gravidade fecham devagar).
  const surgeEfetivoKPa = surgeKPa === null ? null : surgeKPa * (golpeAbrupto ? 1 : ATENUACAO_GOLPE_LENTO);
  return (
    <>
      {/* Bitola/diâmetro são estruturais → só na edição (na execução ficam ocultos;
          a vazão máx. recomendada abaixo já mostra o efeito do diâmetro). */}
      {!emExecucao && (
        <>
          {/* Bitola pré-configurada: seleciona o DN e grava o diâmetro INTERNO tabelado (usado no cálculo de vazão). "Personalizado" libera o mm. */}
          <div className="field">
            <label>{t('form.bitola')}</label>
            <select
              value={props.bitola ?? ''}
              aria-label={t('form.bitola')}
              onChange={(e) => {
                const b = bitolaPorDn(e.target.value);
                if (b) upd({ bitola: b.dn, diametro: b.internoMm });
                else upd({ bitola: undefined });
              }}
            >
              <option value="">{t('form.personalizado')}</option>
              {CATEGORIAS_TUBO.map((cat) => (
                <optgroup key={cat} label={cat}>
                  {CATALOGO_TUBOS.filter((b) => b.categoria === cat).map((b) => (
                    <option key={b.dn} value={b.dn}>
                      {rotuloBitola(b)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          {/* Diâmetro manual: só em "Personalizado" (sem bitola). Com bitola do
              catálogo, o diâmetro interno vem tabelado — o campo manual some. */}
          {!props.bitola && (
            <Num
              label={t('form.diametroInterno')}
              unidade="mm"
              value={props.diametro}
              step={0.1}
              onChange={(v) => upd({ diametro: v, bitola: undefined })}
            />
          )}
        </>
      )}
      {props.diametro > 0 && (
        <p className="telemetry" style={{ marginTop: -4 }}>
          <Trans
            i18nKey="form.vazaoMaxRec"
            values={{ vazao: vazaoMaxRec.toFixed(2), unidade: u.vazao, vel: fmtNumero(velRef, i18n.language) }}
            components={{ 1: <strong /> }}
          />
        </p>
      )}
      {/* Número de Reynolds e regime (só na execução, com fluxo). */}
      {re !== null && (
        <p className="telemetry" style={{ marginTop: -4 }}>
          <Trans
            i18nKey="form.reynolds"
            values={{ re: Math.round(re).toLocaleString(i18n.language), regime: t(`form.regime_${regimeReynolds(re)}`) }}
            components={{ 1: <strong /> }}
          />
        </p>
      )}
      {/* Golpe de aríete: sobrepressão de Joukowsky numa parada súbita vs. o teto.
          O alerta usa o surto EFETIVO (atenuado fora das linhas de bomba). */}
      {surgeKPa !== null && surgeEfetivoKPa !== null && (
        <p className="telemetry" style={{ marginTop: -4, color: surgeEfetivoKPa > tetoGolpe ? '#f43f5e' : undefined }}>
          <Trans
            i18nKey="form.golpeSurge"
            values={{ surge: exibirPressao(surgeKPa, unidades).toFixed(0), teto: exibirPressao(tetoGolpe, unidades).toFixed(0), unidade: labelPressao(unidades) }}
            components={{ 1: <strong /> }}
          />
          {!golpeAbrupto && ' ' + t('form.golpeLento')}
        </p>
      )}
      {/* Registro manual (comando de operação) — fica no básico. Com boia, some
          (a boia governa a abertura). Ativo também na execução (sem disabled). */}
      {!temBoia && (
        <Switch
          checked={props.registro?.aberto ?? true}
          ariaLabel={t('form.registroAberto')}
          onChange={(v) => upd({ registro: { aberto: v } })}
        >
          {t('form.registroAberto')}
        </Switch>
      )}
      {!emExecucao && (
      <Avancado>
      {/* Pressão nominal do tubo (teto do golpe): em branco = usa o limite global. */}
      <Num
        label={t('form.pressaoNominal')}
        unidade={labelPressao(unidades)}
        unidades={unidades}
        dim="pressao"
        step={50}
        value={props.pressaoNominal}
        disabled={emExecucao}
        onChange={(v) => upd({ pressaoNominal: v > 0 ? v : undefined })}
      />
      {/* Perda de carga: comprimento + material + (C de Hazen-Williams | ε de Darcy-Weisbach), só com o atrito ligado (ver ⚙ Opções). */}
      {atrito && (
        <>
          <Num
            label={t('form.comprimento')}
            unidade={u.comp}
            unidades={unidades}
            dim="comp"
            value={props.comprimento ?? 0}
            disabled={emExecucao}
            onChange={(v) => upd({ comprimento: v })}
          />
          {/* Coerência: o comprimento desenvolvido não pode ser menor que o desnível
              entre as pontas. Mostra o desnível e oferece usá-lo como mínimo. */}
          {desnivelM !== undefined && (() => {
            const curto = (props.comprimento ?? COMPRIMENTO_PADRAO_M) < desnivelM - 1e-6;
            return (
              <p className="telemetry" style={{ marginTop: -4, color: curto ? '#d9a441' : undefined }}>
                <Trans
                  i18nKey="form.desnivelPontas"
                  values={{ desnivel: exibirComprimento(desnivelM, unidades).toFixed(1), unidade: u.comp }}
                  components={{ 1: <strong /> }}
                />
                {curto && (
                  <>
                    {' '}
                    <button
                      type="button"
                      className="link-inline"
                      disabled={emExecucao}
                      onClick={() => upd({ comprimento: Math.round(desnivelM * 100) / 100 })}
                    >
                      {t('form.usarDesnivel')}
                    </button>
                  </>
                )}
              </p>
            );
          })()}
          {/* Material: preset que preenche ε (rugosidade) e C. Editar ε/C na mão limpa o material (→ "Personalizado"). */}
          <div className="field">
            <label>{t('form.material')}</label>
            <select
              value={props.material ?? ''}
              disabled={emExecucao}
              aria-label={t('form.material')}
              onChange={(e) => {
                const m = e.target.value as NonNullable<PropsTubo['material']> | '';
                if (m) upd({ material: m, rugosidade: MATERIAIS_TUBO[m].rugosidadeMM, coefC: MATERIAIS_TUBO[m].coefC });
                else upd({ material: undefined });
              }}
            >
              <option value="">{t('form.personalizado')}</option>
              {ORDEM_MATERIAIS.map((m) => (
                <option key={m} value={m}>{t(`materiais.${m}`)}</option>
              ))}
            </select>
          </div>
          {modeloAtrito === 'darcy-weisbach' ? (
            <Num
              label={t('form.rugosidade')}
              unidade="mm"
              value={props.rugosidade ?? 0.0015}
              disabled={emExecucao}
              step={0.001}
              onChange={(v) => upd({ rugosidade: v, material: undefined })}
            />
          ) : (
            <Num
              label={t('form.coefC')}
              value={props.coefC ?? 140}
              disabled={emExecucao}
              step={1}
              onChange={(v) => upd({ coefC: v, material: undefined })}
            />
          )}
        </>
      )}
      {/* Altura de conexão em cada ponta (relativa à base do reservatório).
          0 = fundo; acima disso, só escoa a água acima do bocal. */}
      <Num
        label={t('form.alturaEntrada')}
        unidade={u.comp}
        unidades={unidades}
        dim="comp"
        value={props.alturaEntrada ?? 0}
        disabled={emExecucao}
        onChange={(v) => upd({ alturaEntrada: v })}
      />
      <Num
        label={t('form.alturaSaida')}
        unidade={u.comp}
        unidades={unidades}
        dim="comp"
        value={props.alturaSaida ?? 0}
        disabled={emExecucao}
        onChange={(v) => upd({ alturaSaida: v })}
      />
      <Switch
        checked={props.checkValve ?? false}
        disabled={emExecucao}
        ariaLabel={t('form.checkValve')}
        onChange={(v) => upd({ checkValve: v })}
      >
        {t('form.checkValve')}
      </Switch>
      {/* Boia e ladrão são mutuamente exclusivos (papéis de válvula distintos). */}
      {!temLadrao && (
        <BoiaFields boia={props.boia} upd={upd} unidade={u.comp} unidades={unidades} emExecucao={emExecucao} aoAtivar={{ registro: { aberto: true } }} />
      )}
      {!temBoia && (
        <>
          <Switch
            checked={temLadrao}
            disabled={emExecucao}
            ariaLabel={t('form.ladrao')}
            onChange={(v) => upd({ ladrao: v ? { nivel: 0 } : undefined })}
          >
            {t('form.ladrao')}
          </Switch>
          {temLadrao && (
            <Num
              label={t('form.ladraoNivel')}
              unidade={u.comp}
              unidades={unidades}
              dim="comp"
              value={props.ladrao?.nivel}
              disabled={emExecucao}
              onChange={(v) => upd({ ladrao: { nivel: v } })}
            />
          )}
        </>
      )}
      </Avancado>
      )}
    </>
  );
}

/**
 * Boia mecânica (válvula de nível embutida na aresta). Monitora o reservatório de destino: fecha ao encher (nível ≥ máximo), abre ao baixar (nível ≤ mínimo).
 * Sem histerese/delay (isso é exclusivo do sensor eletrônico).
 */
export function BoiaFields({
  boia,
  upd,
  unidade,
  unidades,
  emExecucao = false,
  aoAtivar = {},
}: {
  boia: NivelControle | undefined;
  upd: Upd;
  unidade?: string;
  unidades?: Unidades;
  emExecucao?: boolean;
  aoAtivar?: Record<string, unknown>;
}) {
  const { t } = useTranslation();
  const ativa = boia !== undefined;
  return (
    <>
      <Switch
        checked={ativa}
        disabled={emExecucao}
        ariaLabel={t('form.boia')}
        onChange={(v) =>
          upd(v ? { boia: { nivelMinimo: 0, nivelMaximo: 1 }, ...aoAtivar } : { boia: undefined })
        }
      >
        {t('form.boia')}
      </Switch>
      {ativa && (
        <>
          <Num
            label={t('form.boiaAbre')}
            unidade={unidade}
            unidades={unidades}
            dim="comp"
            value={boia.nivelMinimo}
            disabled={emExecucao}
            onChange={(v) => upd({ boia: { ...boia, nivelMinimo: v } })}
          />
          <Num
            label={t('form.boiaFecha')}
            unidade={unidade}
            unidades={unidades}
            dim="comp"
            value={boia.nivelMaximo}
            disabled={emExecucao}
            onChange={(v) => upd({ boia: { ...boia, nivelMaximo: v } })}
          />
        </>
      )}
    </>
  );
}

export function BombaForm({ props, emExecucao, upd, u, projeto, pecaId, dispatch }: { props: PropsBomba; emExecucao: boolean; upd: Upd; u: UniLabel; projeto: ProjetoSimulacao; pecaId: string; dispatch: React.Dispatch<Acao> }) {
  const { t } = useTranslation();
  // Quadros do projeto e o que rege esta bomba (se algum). O seletor abaixo é a ESCOLHA de "qual quadro" — a bomba pertence a no máximo um. Ao escolher, o
  // canal é movido para o quadro alvo (fonte da verdade = canais do quadro).
  const quadros = projeto.pecas.filter(isQuadro);
  const regidaPor = quadroDaBomba(projeto, pecaId);
  const escolherQuadro = (novoId: string): void => {
    if ((regidaPor?.id ?? '') === novoId) return;
    // Remove esta bomba de qualquer quadro em que esteja.
    for (const q of quadros) {
      if (q.props.canais.some((c) => c.bomba === pecaId)) {
        dispatch({ tipo: 'ATUALIZAR_PROPS', id: q.id, props: { canais: q.props.canais.filter((c) => c.bomba !== pecaId) } as never });
      }
    }
    // Adiciona ao quadro escolhido (modo 'auto' por padrão; ajusta-se no quadro).
    const alvo = quadros.find((q) => q.id === novoId);
    if (alvo) {
      dispatch({ tipo: 'ATUALIZAR_PROPS', id: alvo.id, props: { canais: [...alvo.props.canais.filter((c) => c.bomba !== pecaId), { bomba: pecaId, modo: 'auto' }] } as never });
    }
  };
  // Modelo do catálogo (preset): preenche vazão/altura/NPSH. Editar as specs na mão limpa o modelo.
  const modelo = modeloBombaPorId(props.modeloBomba);
  const escolherModelo = (id: string): void => {
    const m = modeloBombaPorId(id);
    if (m) upd({ modeloBomba: m.id, vazaoNominal: m.vazaoNominal, alturaNominal: m.alturaNominal, alturaFechamento: m.alturaFechamento, vazaoMaxima: m.vazaoMaxima, npshRequerido: m.npshRequerido });
    else upd({ modeloBomba: undefined });
  };
  return (
    <>
      {/* Modelo pré-configurado (catálogo): preenche vazão, altura e NPSH.
          Estrutural → só na edição. */}
      {!emExecucao && (
        <div className="field">
          <label>{t('form.modeloBomba')}</label>
          <select
            value={props.modeloBomba ?? ''}
            aria-label={t('form.modeloBomba')}
            onChange={(e) => escolherModelo(e.target.value)}
          >
            <option value="">{t('form.personalizado')}</option>
            {GRUPOS_BOMBA.map((g) => (
              <optgroup key={g} label={t(`form.grupoBomba_${g}`)}>
                {CATALOGO_BOMBAS.filter((m) => m.grupo === g).map((m) => (
                  <option key={m.id} value={m.id}>{m.nome}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      )}
      {modelo ? (
        // Modelo do catálogo escolhido → specs vêm dele (como a bitola do tubo):
        // os campos editáveis somem e mostramos os valores como readout.
        <>
          <p className="telemetry" style={{ marginTop: -4 }}>
            {t('form.bombaModeloInfo', { potencia: modelo.potenciaCV, watts: modelo.potenciaW, aplicacao: modelo.aplicacao })}
          </p>
          <p className="telemetry" style={{ marginTop: -4 }}>
            {t('form.bombaModeloSpecs', {
              vazao: exibirVazao(modelo.vazaoNominal, projeto.unidades).toFixed(2),
              uVazao: u.vazao,
              altura: exibirComprimento(modelo.alturaNominal, projeto.unidades).toFixed(1),
              fechamento: exibirComprimento(modelo.alturaFechamento, projeto.unidades).toFixed(1),
              maxima: exibirVazao(modelo.vazaoMaxima, projeto.unidades).toFixed(2),
              uComp: u.comp,
              npsh: modelo.npshRequerido !== undefined
                ? `${exibirComprimento(modelo.npshRequerido, projeto.unidades).toFixed(1)} ${u.comp}`
                : t('form.naoAplicavel'),
            })}
          </p>
        </>
      ) : (
        !emExecucao && (
        <>
          <Num label={t('form.vazaoNominal')} unidade={u.vazao} unidades={projeto.unidades} dim="vazao" value={props.vazaoNominal} onChange={(v) => upd({ vazaoNominal: v, modeloBomba: undefined })} />
          {/* Altura nominal deriva a curva automaticamente; a altura real da instalação reduz a vazão. */}
          <Num
            label={t('form.alturaNominal')}
            unidade={u.comp}
            unidades={projeto.unidades}
            dim="comp"
            value={props.alturaNominal ?? (props.curva && props.curva.k > 0 ? props.vazaoNominal / props.curva.k : 0)}
            step={0.5}
            onChange={(v) => upd({ alturaNominal: v > 0 ? v : undefined, curva: undefined, modeloBomba: undefined })}
          />
          <p className="telemetry" style={{ marginTop: -4 }}>
            {t('form.alturaNominalDica')}
          </p>
          {/* Altura de fechamento (shut-off): com ela a curva passa pelo ponto nominal e zera aqui (#88). */}
          <Num
            label={t('form.alturaFechamento')}
            unidade={u.comp}
            unidades={projeto.unidades}
            dim="comp"
            value={props.alturaFechamento ?? 0}
            step={0.5}
            onChange={(v) => upd({ alturaFechamento: v > 0 ? v : undefined, modeloBomba: undefined })}
          />
          <p className="telemetry" style={{ marginTop: -4 }}>
            {t('form.alturaFechamentoDica')}
          </p>
          {/* Vazão máxima: o teto da bomba, somadas as saídas (#99). */}
          <Num
            label={t('form.vazaoMaxima')}
            unidade={u.vazao}
            unidades={projeto.unidades}
            dim="vazao"
            value={props.vazaoMaxima ?? 0}
            onChange={(v) => upd({ vazaoMaxima: v > 0 ? v : undefined, modeloBomba: undefined })}
          />
          <p className="telemetry" style={{ marginTop: -4 }}>
            {t('form.vazaoMaximaDica')}
          </p>
        </>
        )
      )}
      {/* Seletor de quadro (estrutural): só na edição e se existir algum quadro. */}
      {!emExecucao && quadros.length > 0 && (
        <div className="field">
          <label>{t('form.bombaQuadro')}</label>
          <select
            value={regidaPor?.id ?? ''}
            aria-label={t('form.bombaQuadro')}
            onChange={(e) => escolherQuadro(e.target.value)}
          >
            <option value="">{t('form.bombaSemQuadro')}</option>
            {quadros.map((q) => (
              <option key={q.id} value={q.id}>{nomePeca(q)}</option>
            ))}
          </select>
        </div>
      )}
      {/* Regida por um quadro → o modo/boia é definido lá (controle direto some).
          Sem quadro → o seletor de modo direto de sempre. */}
      {regidaPor ? (
        <p className="telemetry" style={{ marginTop: -4 }}>
          🎛️ {t('form.bombaRegida', { nome: nomePeca(regidaPor) })}
        </p>
      ) : (
        <div className="field">
          <label>{t('form.controleBomba')}</label>
          <select
            value={props.modoControle ?? 'auto'}
            aria-label={t('form.controleBomba')}
            onChange={(e) => upd({ modoControle: e.target.value })}
          >
            <option value="auto">{t('form.controleAuto')}</option>
            <option value="ligado">{t('form.controleLigado')}</option>
            <option value="desligado">{t('form.controleDesligado')}</option>
          </select>
        </div>
      )}
      {!emExecucao && (
      <Avancado>
        {/* NPSH requerido (m): dado de catálogo. Com um modelo escolhido vem dele
            (some daqui, como as demais specs); em "Personalizado", editável. */}
        {!modelo && (
          <>
            <Num
              label={t('form.npshRequerido')}
              unidade={u.comp}
              unidades={projeto.unidades}
              dim="comp"
              value={props.npshRequerido ?? 0}
              disabled={emExecucao}
              step={0.1}
              onChange={(v) => upd({ npshRequerido: v > 0 ? v : undefined, modeloBomba: undefined })}
            />
            <p className="telemetry" style={{ marginTop: -4 }}>
              {t('form.npshRequeridoDica')}
            </p>
          </>
        )}
        {/* Bomba dupla em revezamento: rodízio de desgaste entre duas metades
            (mesma vazão e tubulação). Regida por quadro → controlado LÁ. */}
        {!regidaPor && (
          <Switch
            checked={props.revezamento ?? false}
            disabled={emExecucao}
            ariaLabel={t('form.revezamentoLabel')}
            onChange={(v) => upd({ revezamento: v })}
          >
            {t('form.revezamento')}
          </Switch>
        )}
        {/* Válvula de retenção na linha (#91): parada, a bomba não deixa a água voltar. */}
        <Switch
          checked={props.retencao ?? false}
          disabled={emExecucao}
          ariaLabel={t('form.retencaoBombaLabel')}
          onChange={(v) => upd({ retencao: v || undefined })}
        >
          {t('form.retencaoBomba')}
        </Switch>
        <p className="telemetry" style={{ marginTop: -4 }}>
          {t('form.retencaoBombaDica')}
        </p>
      </Avancado>
      )}
    </>
  );
}

export function JuncaoForm({ props, emExecucao, upd }: { props: PropsJuncao; emExecucao: boolean; upd: Upd }) {
  const { t } = useTranslation();
  const temDiam = props.diametro !== undefined && props.diametro > 0;
  return (
    <>
      <Switch
        checked={temDiam}
        disabled={emExecucao}
        ariaLabel={t('form.estrangularLabel')}
        // Ao ligar, assume a bitola DN110 (mesmo default dos tubos maiores);
        // ao desligar, limpa diâmetro e bitola.
        onChange={(marcado) => {
          const b = bitolaPorDn('DN110');
          if (marcado && b) upd({ diametro: b.internoMm, bitola: b.dn });
          else if (marcado) upd({ diametro: 100, bitola: undefined });
          else upd({ diametro: undefined, bitola: undefined });
        }}
      >
        {t('form.estrangular')}
      </Switch>
      {temDiam && (
        <>
          {/* Mesma lista de bitolas dos tubos: seleciona o DN e grava o diâmetro
              INTERNO tabelado. "Personalizado" libera o mm. */}
          <div className="field">
            <label>{t('form.bitola')}</label>
            <select
              value={props.bitola ?? ''}
              disabled={emExecucao}
              aria-label={t('form.bitolaJuncao')}
              onChange={(e) => {
                const b = bitolaPorDn(e.target.value);
                if (b) upd({ bitola: b.dn, diametro: b.internoMm });
                else upd({ bitola: undefined });
              }}
            >
              <option value="">{t('form.personalizado')}</option>
              {CATEGORIAS_TUBO.map((cat) => (
                <optgroup key={cat} label={cat}>
                  {CATALOGO_TUBOS.filter((b) => b.categoria === cat).map((b) => (
                    <option key={b.dn} value={b.dn}>
                      {rotuloBitola(b)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          {/* Editar o diâmetro na mão limpa a bitola (vira "Personalizado"). */}
          <Num
            label={t('form.diametroInternoJuncao')}
            unidade="mm"
            value={props.diametro}
            disabled={emExecucao}
            step={0.1}
            onChange={(v) => upd({ diametro: v, bitola: undefined })}
          />
        </>
      )}
    </>
  );
}

export function ConsumoForm({
  props,
  emExecucao,
  upd,
  u,
  unidades,
}: {
  props: PropsConsumo;
  emExecucao: boolean;
  upd: Upd;
  u: UniLabel;
  unidades: Unidades;
}) {
  const { t } = useTranslation();
  return (
    <>
      <GeradorForm gerador={props.gerador} emExecucao={emExecucao} u={u} unidades={unidades} upd={(g) => upd({ gerador: g })} />
      {/* Abrir/fechar a saída é um COMANDO de operação — ativo também na execução. */}
      <Switch
        checked={props.aberto ?? true}
        ariaLabel={t('form.saidaAberta')}
        onChange={(v) => upd({ aberto: v })}
      >
        {t('form.saidaAberta')}
      </Switch>
    </>
  );
}

export function FonteForm({ props, emExecucao, upd, u, unidades }: { props: PropsFonte; emExecucao: boolean; upd: Upd; u: UniLabel; unidades: Unidades }) {
  // A boia é uma válvula de NÍVEL que fica no cano/entrada do tanque — por isso é configurada no tubo, não na fonte (suprimento externo). Aqui só o gerador de
  // vazão de abastecimento.
  return <GeradorForm gerador={props.gerador} emExecucao={emExecucao} u={u} unidades={unidades} upd={(g) => upd({ gerador: g })} />;
}

export function AlivioForm({ props, emExecucao, upd, unidades }: { props: PropsAlivio; emExecucao: boolean; upd: Upd; unidades: Unidades }) {
  const { t } = useTranslation();
  // Na execução o setpoint é estrutural (travado) → vira leitura; some o orifício.
  if (emExecucao) {
    return (
      <p className="telemetry" style={{ marginTop: 0 }}>
        {t('form.pressaoAbertura')}: <strong>{exibirPressao(props.pressaoAbertura, unidades).toFixed(0)} {labelPressao(unidades)}</strong>
      </p>
    );
  }
  return (
    <>
      {/* Setpoint de abertura (kPa canônico; exibido na unidade de pressão do projeto). */}
      <Num
        label={t('form.pressaoAbertura')}
        unidade={labelPressao(unidades)}
        unidades={unidades}
        dim="pressao"
        value={props.pressaoAbertura}
        step={10}
        onChange={(v) => upd({ pressaoAbertura: v })}
      />
      <p className="telemetry" style={{ marginTop: -4 }}>
        {t('form.alivioDica')}
      </p>
      <Avancado>
        {/* Orifício de descarga (sempre em mm, como os diâmetros de tubo). */}
        <Num
          label={t('form.diametroOrificio')}
          unidade="mm"
          value={props.diametro ?? 25}
          step={1}
          onChange={(v) => upd({ diametro: v > 0 ? v : undefined })}
        />
      </Avancado>
    </>
  );
}

export function SensorForm({
  props,
  emExecucao,
  projeto,
  upd,
  u,
  pecaId,
  dispatch,
}: {
  props: PropsSensor;
  emExecucao: boolean;
  projeto: ProjetoSimulacao;
  upd: Upd;
  u: UniLabel;
  pecaId: string;
  dispatch: React.Dispatch<Acao>;
}) {
  const { t } = useTranslation();
  const bombas = projeto.pecas.filter(isBomba);
  const alvos = props.bombasAlvo;
  const alternarAlvo = (id: string, marcado: boolean): void =>
    upd({ bombasAlvo: marcado ? [...alvos, id] : alvos.filter((x) => x !== id) });
  const reversa = props.reversa ?? false;
  // Membro de um quadro (simétrico à bomba): o seletor escolhe "qual quadro"; o vínculo direto (bombasAlvo) fica inativo. Ao remover, limpa também os canais
  // que apontavam para esta boia.
  const quadros = projeto.pecas.filter(isQuadro);
  const membroDe = quadroDoSensor(projeto, pecaId);
  // "Seguido?": alguma bomba do quadro (canal 'auto') efetivamente segue esta boia? (canal sem seleção segue todos os membros — o fallback do motor.)
  const membroSeguido =
    membroDe != null &&
    (membroDe.props as PropsQuadro).canais.some((c) => {
      if (c.modo !== 'auto') return false;
      const marcados = sensoresDoCanal(c);
      const efetivos = marcados.length > 0 ? marcados : (membroDe.props as PropsQuadro).sensores ?? [];
      return efetivos.includes(pecaId);
    });
  const escolherQuadro = (novoId: string): void => {
    if ((membroDe?.id ?? '') === novoId) return;
    for (const q of quadros) {
      if ((q.props.sensores ?? []).includes(pecaId)) {
        dispatch({
          tipo: 'ATUALIZAR_PROPS',
          id: q.id,
          props: {
            sensores: (q.props.sensores ?? []).filter((s) => s !== pecaId),
            canais: q.props.canais.map((c) => (c.sensor === pecaId ? { ...c, sensor: undefined } : c)),
          } as never,
        });
      }
    }
    const alvo = quadros.find((q) => q.id === novoId);
    if (alvo) {
      dispatch({ tipo: 'ATUALIZAR_PROPS', id: alvo.id, props: { sensores: [...(alvo.props.sensores ?? []).filter((s) => s !== pecaId), pecaId] } as never });
    }
  };
  return (
    <>
      {/* Habilitar/desabilitar o sensor é um COMANDO de operação — ativo também na execução. Desabilitado, ele não emite decisão (nem direto, nem via
          quadro). */}
      <Switch
        checked={props.ativo ?? true}
        ariaLabel={t('form.sensorAtivo')}
        onChange={(v) => upd({ ativo: v })}
      >
        {t('form.sensorAtivo')}
      </Switch>
      {!emExecucao && quadros.length > 0 && (
        <div className="field">
          <label>{t('form.bombaQuadro')}</label>
          <select
            value={membroDe?.id ?? ''}
            aria-label={t('form.bombaQuadro')}
            onChange={(e) => escolherQuadro(e.target.value)}
          >
            <option value="">{t('form.bombaSemQuadro')}</option>
            {quadros.map((q) => (
              <option key={q.id} value={q.id}>{nomePeca(q)}</option>
            ))}
          </select>
        </div>
      )}
      {membroDe ? (
        // Membro de um quadro → TODOS os ajustes (níveis, reverso, histerese, delay) são feitos no inspetor do quadro. Aqui só a nota de vínculo.
        <>
          <p className="telemetry" style={{ margin: 0 }}>
            🎛️ {t('form.sensorRegido', { nome: nomePeca(membroDe) })}
          </p>
          {/* Aviso: membro do quadro mas nenhuma bomba (canal 'auto') o segue — 
              e o vínculo direto está inativo → o sensor não tem efeito. */}
          {!membroSeguido && (
            <p className="telemetry" style={{ margin: 0, color: '#e0863b' }}>
              ⚠️ {t('form.sensorSolto')}
            </p>
          )}
        </>
      ) : (
        // Bombas-alvo e níveis são estruturais → só na edição.
        !emExecucao && (
        <>
          <div className="field">
            <label>{t('form.bombasControladas')}</label>
            {bombas.length === 0 ? (
              <p className="telemetry" style={{ margin: 0 }}>{t('form.semBombas')}</p>
            ) : (
              bombas.map((b) => {
                const nome = b.rotulo && b.rotulo.trim() ? b.rotulo : b.id;
                return (
                <label className="checkbox" key={b.id}>
                  <input
                    type="checkbox"
                    checked={alvos.includes(b.id)}
                    aria-label={t('form.controlar', { nome })}
                    onChange={(e) => alternarAlvo(b.id, e.target.checked)}
                  />
                  {nome}
                </label>
                );
              })
            )}
          </div>
          <Num
            label={reversa ? t('form.nivelMinDesliga') : t('form.nivelMinLiga')}
            unidade={u.comp}
            unidades={projeto.unidades}
            dim="comp"
            value={props.nivelMinimo}
            onChange={(v) => upd({ nivelMinimo: v })}
          />
          <Num
            label={reversa ? t('form.nivelMaxLiga') : t('form.nivelMaxDesliga')}
            unidade={u.comp}
            unidades={projeto.unidades}
            dim="comp"
            value={props.nivelMaximo}
            onChange={(v) => upd({ nivelMaximo: v })}
          />
          <Avancado>
            <Switch
              checked={reversa}
              ariaLabel={t('form.reversoLabel')}
              onChange={(v) => upd({ reversa: v })}
            >
              {t('form.reverso')}
            </Switch>
            <Switch checked={props.histerese ?? false} ariaLabel={t('form.histerese')} onChange={(v) => upd({ histerese: v })}>
              {t('form.histerese')}
            </Switch>
            <Num label={t('form.delay')} value={props.delay} onChange={(v) => upd({ delay: v })} />
          </Avancado>
        </>
        )
      )}
    </>
  );
}

/**
 * Quadro de comandos (MCC): uma linha por bomba controlada — modo (Automático/Manual/Desligado) e, no automático, qual boia/sensor respeitar. Quem estiver
 * aqui passa a obedecer o quadro (o controle direto da bomba/sensor fica inativo).
 */
export function QuadroForm({
  props,
  emExecucao,
  upd,
  u,
  projeto,
  dispatch,
}: {
  props: PropsQuadro;
  emExecucao: boolean;
  upd: Upd;
  u: UniLabel;
  projeto: ProjetoSimulacao;
  dispatch: React.Dispatch<Acao>;
}) {
  const { t } = useTranslation();
  // Arraste-e-solte a sequência de sensores dentro de um canal (desktop). Guarda qual item (canal + posição) está sendo arrastado; ▲▼ são a reserva acessível.
  const [arrastando, setArrastando] = useState<{ canal: number; pos: number } | null>(null);
  // Sensores-membro deste quadro (escolhidos no inspetor de cada sensor). Aqui é onde TODOS os ajustes deles (níveis, reverso, histerese, delay) são feitos —
  // gravados de volta nas props do próprio sensor via `dispatch` (cross-piece).
  const membrosSensor = (props.sensores ?? [])
    .map((id) => projeto.pecas.find((p) => p.id === id))
    .filter((p): p is Peca => !!p && isSensor(p));
  const canais = props.canais;
  const logica = props.logica ?? 'OU';
  const atualiza = (i: number, patch: Partial<CanalQuadro>): void =>
    upd({ canais: canais.map((c, k) => (k === i ? { ...c, ...patch } : c)) });
  const updSensor = (id: string, patch: Partial<PropsSensor>): void =>
    dispatch({ tipo: 'ATUALIZAR_PROPS', id, props: patch as never });
  const nomeBomba = (id: string): string => {
    const b = projeto.pecas.find((p) => p.id === id);
    return b ? nomePeca(b) : id;
  };
  const sensoresDoCanalUI = (c: CanalQuadro): string[] => c.sensores ?? (c.sensor ? [c.sensor] : []);
  // Grava a sequência ordenada de sensores + os operadores dos gaps, sempre
  // normalizados ao tamanho `n-1` (padrão = lógica global). Migra o legado `sensor`.
  const gravarSequencia = (i: number, sensores: string[], operadores: ('E' | 'OU')[]): void =>
    atualiza(i, {
      sensores,
      operadores: Array.from({ length: Math.max(0, sensores.length - 1) }, (_, k) => operadores[k] ?? logica),
      sensor: undefined,
    });
  const adicionarSensorCanal = (i: number, sid: string): void => {
    const c = canais[i];
    if (!c) return;
    const atuais = sensoresDoCanalUI(c);
    if (atuais.includes(sid)) return;
    gravarSequencia(i, [...atuais, sid], [...operadoresDoCanal(c, logica), logica]);
  };
  const removerSensorCanal = (i: number, sid: string): void => {
    const c = canais[i];
    if (!c) return;
    const atuais = sensoresDoCanalUI(c);
    const pos = atuais.indexOf(sid);
    if (pos < 0) return;
    // Remove o operador adjacente ao sensor retirado (o gap antes dele, ou o primeiro se ele era o primeiro) para manter o alinhamento posicional.
    const ops = operadoresDoCanal(c, logica).filter((_, k) => k !== (pos > 0 ? pos - 1 : 0));
    gravarSequencia(i, atuais.filter((x) => x !== sid), ops);
  };
  const moverSensorCanal = (i: number, de: number, para: number): void => {
    const c = canais[i];
    if (!c) return;
    const atuais = sensoresDoCanalUI(c);
    if (para < 0 || para >= atuais.length || de === para) return;
    const novos = [...atuais];
    const [m] = novos.splice(de, 1);
    novos.splice(para, 0, m!);
    // Operadores ficam presos à POSIÇÃO do gap (não ao par); re-normaliza no tamanho.
    gravarSequencia(i, novos, operadoresDoCanal(c, logica));
  };
  const definirOperador = (i: number, gap: number, valor: 'E' | 'OU'): void => {
    const c = canais[i];
    if (!c) return;
    const ops = operadoresDoCanal(c, logica);
    ops[gap] = valor;
    atualiza(i, { operadores: ops });
  };
  // Cor por membro: cada boia/sensor e cada bomba ganha um tom distinto, reusado como etiqueta ao lado da caixa de seleção do sensor no canal da bomba.
  const idsMembros = [...membrosSensor.map((s) => s.id), ...canais.map((c) => c.bomba)];
  const corMembro = (id: string): string =>
    CORES_MEMBRO[Math.max(0, idsMembros.indexOf(id)) % CORES_MEMBRO.length]!;
  const chip = (cor: string): React.ReactElement => (
    <span className="membro-chip" style={{ background: cor }} aria-hidden="true" />
  );
  const rotuloModo = (modo: CanalQuadro['modo']): string =>
    modo === 'auto'
      ? t('form.quadroModoAuto')
      : modo === 'manual'
        ? t('form.quadroModoManual')
        : t('form.quadroModoDesligado');

  // Quadro sem bombas e sem sensores → nada a configurar ainda.
  if (canais.length === 0 && membrosSensor.length === 0) {
    return <p className="telemetry" style={{ margin: 0 }}>{t('form.quadroVazio')}</p>;
  }
  return (
    <>
      {/* O operador E/OU agora é escolhido por gap na sequência de cada bomba; a
          `logica` global permanece só como padrão interno de novos gaps/fallback. */}

      {/* Sensores-membro: níveis/reverso/histerese/delay editados aqui. */}
      {membrosSensor.map((s) => {
        const sp = s.props as PropsSensor;
        const rev = sp.reversa ?? false;
        const cor = corMembro(s.id);
        return (
          <details key={s.id} className="quadro-membro" style={{ borderLeftColor: cor }}>
            <summary>
              {chip(cor)}
              <span className="membro-nome">📡 {nomePeca(s)}</span>
              {rev && <span className="membro-tag">{t('form.reverso')}</span>}
            </summary>
            <Switch
              checked={rev}
              disabled={emExecucao}
              ariaLabel={t('form.reversoLabel')}
              onChange={(v) => updSensor(s.id, { reversa: v })}
            >
              {t('form.reverso')}
            </Switch>
            <Num
              label={rev ? t('form.nivelMinDesliga') : t('form.nivelMinLiga')}
              unidade={u.comp}
              unidades={projeto.unidades}
              dim="comp"
              disabled={emExecucao}
              value={sp.nivelMinimo}
              onChange={(v) => updSensor(s.id, { nivelMinimo: v })}
            />
            <Num
              label={rev ? t('form.nivelMaxLiga') : t('form.nivelMaxDesliga')}
              unidade={u.comp}
              unidades={projeto.unidades}
              dim="comp"
              disabled={emExecucao}
              value={sp.nivelMaximo}
              onChange={(v) => updSensor(s.id, { nivelMaximo: v })}
            />
            <Switch
              checked={sp.histerese ?? false}
              disabled={emExecucao}
              ariaLabel={t('form.histerese')}
              onChange={(v) => updSensor(s.id, { histerese: v })}
            >
              {t('form.histerese')}
            </Switch>
            <Num label={t('form.delay')} disabled={emExecucao} value={sp.delay} onChange={(v) => updSensor(s.id, { delay: v })} />
          </details>
        );
      })}

      {/* Bombas-membro: modo, sensores seguidos (auto) e revezamento. */}
      {canais.length > 0 && <label>{t('form.quadroCanais')}</label>}
      {canais.map((c, i) => {
        const seguidos = sensoresDoCanalUI(c);
        const operadores = operadoresDoCanal(c, logica);
        const disponiveis = membrosSensor.filter((s) => !seguidos.includes(s.id));
        const rev = c.revezamento ?? false;
        const cor = corMembro(c.bomba);
        return (
        <details key={c.bomba} className="quadro-membro" style={{ borderLeftColor: cor }}>
          <summary>
            {chip(cor)}
            <span className="membro-nome">⚙️ {nomeBomba(c.bomba)}</span>
            <span className="membro-tag">{rotuloModo(c.modo)}</span>
          </summary>
          <div className="field">
            <label>{t('form.quadroModo')}</label>
            {/* O modo (auto/manual/desligado) é um COMANDO — ativo na execução. */}
            <select
              value={c.modo}
              aria-label={t('form.quadroModo')}
              onChange={(e) => atualiza(i, { modo: e.target.value as CanalQuadro['modo'] })}
            >
              <option value="auto">{t('form.quadroModoAuto')}</option>
              <option value="manual">{t('form.quadroModoManual')}</option>
              <option value="desligado">{t('form.quadroModoDesligado')}</option>
            </select>
          </div>
          {c.modo === 'auto' && (
            <div className="field">
              <label>{t('form.quadroSensores')}</label>
              {membrosSensor.length === 0 ? (
                <p className="telemetry" style={{ margin: 0 }}>{t('form.quadroSemSensor')}</p>
              ) : (
                <>
                  {/* Sequência ORDENADA dos sensores seguidos. Entre pares consecutivos, um operador E/OU independente. Avaliação
                      esquerda→direita (= de cima para baixo). */}
                  <ol className="quadro-seq">
                    {seguidos.map((sid, pos) => {
                      const s = membrosSensor.find((m) => m.id === sid);
                      return (
                        <li key={sid}>
                          {pos > 0 && (
                            <select
                              className="op-select"
                              value={operadores[pos - 1]}
                              disabled={emExecucao}
                              aria-label={t('form.quadroOperador', { n: pos })}
                              onChange={(e) => definirOperador(i, pos - 1, e.target.value as 'E' | 'OU')}
                            >
                              <option value="E">{t('form.opE')}</option>
                              <option value="OU">{t('form.opOu')}</option>
                            </select>
                          )}
                          <div
                            className="seq-item"
                            draggable={!emExecucao}
                            onDragStart={() => setArrastando({ canal: i, pos })}
                            onDragOver={(e) => {
                              if (arrastando?.canal === i) e.preventDefault();
                            }}
                            onDrop={() => {
                              if (arrastando?.canal === i) moverSensorCanal(i, arrastando.pos, pos);
                              setArrastando(null);
                            }}
                            onDragEnd={() => setArrastando(null)}
                          >
                            <span className="arraste" aria-hidden="true" title={t('form.quadroArrastar')}>⋮⋮</span>
                            {chip(corMembro(sid))}
                            <span className="seq-nome">{s ? nomePeca(s) : sid}</span>
                            <span className="seq-botoes">
                              <button
                                type="button"
                                disabled={emExecucao || pos === 0}
                                aria-label={t('form.quadroSubir', { nome: s ? nomePeca(s) : sid })}
                                onClick={() => moverSensorCanal(i, pos, pos - 1)}
                              >▲</button>
                              <button
                                type="button"
                                disabled={emExecucao || pos === seguidos.length - 1}
                                aria-label={t('form.quadroDescer', { nome: s ? nomePeca(s) : sid })}
                                onClick={() => moverSensorCanal(i, pos, pos + 1)}
                              >▼</button>
                              <button
                                type="button"
                                className="danger"
                                disabled={emExecucao}
                                aria-label={t('form.quadroTirarSensor', { nome: s ? nomePeca(s) : sid })}
                                onClick={() => removerSensorCanal(i, sid)}
                              >×</button>
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                  {/* Adicionar um membro ainda fora da sequência (vai ao fim). */}
                  {disponiveis.length > 0 && (
                    <select
                      className="add-sensor"
                      value=""
                      disabled={emExecucao}
                      aria-label={t('form.quadroAdicionarSensor')}
                      onChange={(e) => {
                        if (e.target.value) adicionarSensorCanal(i, e.target.value);
                      }}
                    >
                      <option value="">{t('form.quadroAdicionarSensor')}</option>
                      {disponiveis.map((s) => (
                        <option key={s.id} value={s.id}>{nomePeca(s)}</option>
                      ))}
                    </select>
                  )}
                  {/* Nenhum na sequência = segue TODOS os membros (o motor faz esse
                      fallback, para uma boia-membro nunca ser ignorada). */}
                  {seguidos.length === 0 && (
                    <p className="telemetry" style={{ margin: 0 }}>{t('form.quadroSensoresTodos')}</p>
                  )}
                </>
              )}
            </div>
          )}
          <Switch
            checked={rev}
            disabled={emExecucao}
            ariaLabel={t('form.quadroRevezamento')}
            onChange={(v) => atualiza(i, { revezamento: v, unidade: v ? c.unidade : undefined })}
          >
            {t('form.quadroRevezamento')}
          </Switch>
          {rev && (
            <div className="field">
              <label>{t('form.quadroUnidade')}</label>
              <select
                value={c.unidade === undefined ? '' : String(c.unidade)}
                disabled={emExecucao}
                aria-label={t('form.quadroUnidade')}
                onChange={(e) => atualiza(i, { unidade: e.target.value === '' ? undefined : (Number(e.target.value) as 1 | 2) })}
              >
                <option value="">{t('form.quadroUnidadeAlterna')}</option>
                <option value="1">{t('form.quadroUnidade1')}</option>
                <option value="2">{t('form.quadroUnidade2')}</option>
              </select>
            </div>
          )}
        </details>
        );
      })}
    </>
  );
}

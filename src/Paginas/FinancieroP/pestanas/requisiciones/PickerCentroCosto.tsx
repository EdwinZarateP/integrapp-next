'use client';

/**
 * Modal «Seleccionar Centro de Costo Autorizado»: arma el código de 7 dígitos
 * por 4 segmentos (Nivel/Ciudad · Mayor/Unidad · Grupo/Área · Clase/Cliente)
 * con vista previa del nombre completo, o elige un código directo (vehículos).
 * Puerto React de reqAbrirSelectorCCFila / reqActualizarPreviewCCPicker /
 * reqAplicarCCPicker de views-requisiciones.js (módulo externo).
 */
import { useState } from 'react';
import { FaCheck } from 'react-icons/fa';
import { Campo, ModalFin } from '../../nucleo/componentes';
import { CC_DIRECTOS, CC_SEGMENTOS } from '../../utiles/constantesReq';

type Seg = keyof typeof CC_SEGMENTOS;

interface Props {
  valor: string;
  onElegir: (cc: string) => void;
  onCerrar: () => void;
}

/** Segmentos iniciales: si el valor actual es un código 7 dígitos que calza en
 *  la matriz, parte de él (puerto del reqAbrirSelectorCCFila original). */
function segmentosIniciales(valor: string): Record<Seg, string> {
  const d = String(valor || '').replace(/\D/g, '');
  const defecto: Record<Seg, string> = { nivel: '01', mayor: '0', grupo: '01', clase: '00' };
  if (d.length < 6 || d.length > 7) return defecto;
  const c7 = d.padStart(7, '0');
  const cand: Record<Seg, string> = { nivel: c7.slice(0, 2), mayor: c7.slice(2, 3), grupo: c7.slice(3, 5), clase: c7.slice(5, 7) };
  return (Object.keys(cand) as Seg[]).every((k) => CC_SEGMENTOS[k][cand[k]] !== undefined)
    ? cand
    : defecto;
}

export default function PickerCentroCosto({ valor, onElegir, onCerrar }: Props) {
  const [seg, setSeg] = useState<Record<Seg, string>>(() => segmentosIniciales(valor));
  const [directo, setDirecto] = useState('');

  const codigo = `${seg.nivel}${seg.mayor}${seg.grupo}${seg.clase}`;
  const nombre = [CC_SEGMENTOS.nivel[seg.nivel], CC_SEGMENTOS.mayor[seg.mayor], CC_SEGMENTOS.grupo[seg.grupo], CC_SEGMENTOS.clase[seg.clase]].filter(Boolean).join(' ');

  const aplicar = (cc: string) => {
    if (cc) onElegir(cc);
    onCerrar();
  };

  const opciones = (tipo: Seg) => Object.entries(CC_SEGMENTOS[tipo])
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([k, v]) => <option key={k} value={k}>{k} · {v}</option>);

  return (
    <ModalFin titulo="Seleccionar Centro de Costo Autorizado" onCerrar={onCerrar} ancho={680}>
      <p className="fin-suave" style={{ margin: '0 0 12px', fontSize: 12 }}>
        Elige por Ciudad, Unidad, Área y Cliente, o selecciona un código directo / vehículo autorizado.
      </p>

      <div className="fin-grid">
        <Campo etiqueta="1. Nivel (Ciudad)">
          <select className="fin-input" value={seg.nivel} onChange={(e) => setSeg({ ...seg, nivel: e.target.value })}>
            {opciones('nivel')}
          </select>
        </Campo>
        <Campo etiqueta="2. Mayor (Unidad de negocio)">
          <select className="fin-input" value={seg.mayor} onChange={(e) => setSeg({ ...seg, mayor: e.target.value })}>
            {opciones('mayor')}
          </select>
        </Campo>
        <Campo etiqueta="3. Grupo (Área / Proceso)">
          <select className="fin-input" value={seg.grupo} onChange={(e) => setSeg({ ...seg, grupo: e.target.value })}>
            {opciones('grupo')}
          </select>
        </Campo>
        <Campo etiqueta="4. Clase (Cliente / General)">
          <select className="fin-input" value={seg.clase} onChange={(e) => setSeg({ ...seg, clase: e.target.value })}>
            {opciones('clase')}
          </select>
        </Campo>
      </div>

      {/* Vista previa del nombre completo (puerto de reqActualizarPreviewCCPicker) */}
      <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: 12, marginTop: 4 }}>
        <p style={{ margin: 0, fontSize: 10.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#15803d' }}>
          Nombre completo del Centro de Costo seleccionado
        </p>
        <p style={{ margin: '6px 0 0', fontSize: 13, fontWeight: 900, color: '#14532d', wordBreak: 'break-word' }}>
          <span style={{ fontFamily: 'monospace', background: '#bbf7d0', borderRadius: 4, padding: '2px 6px', marginRight: 6 }}>{codigo}</span>
          {nombre}
        </p>
      </div>

      {/* Códigos directos / vehículos autorizados (puerto de reqCentros) */}
      <div style={{ marginTop: 12 }}>
        <Campo etiqueta="O elige un código directo / vehículo autorizado:">
          <select className="fin-input" value={directo}
                  onChange={(e) => { setDirecto(e.target.value); if (e.target.value) aplicar(e.target.value); }}>
            <option value="">— Seleccionar código directo / especial —</option>
            {CC_DIRECTOS.map((d) => <option key={d.codigo} value={d.codigo}>{d.codigo} · {d.nombre}</option>)}
          </select>
        </Campo>
      </div>

      <div className="fin-modalPie">
        <button className="fin-btn fin-btnSecundario" onClick={onCerrar}>Cancelar</button>
        <button className="fin-btn fin-btnPrimario" onClick={() => aplicar(codigo)}>
          <FaCheck /> Usar este centro de costo
        </button>
      </div>
    </ModalFin>
  );
}

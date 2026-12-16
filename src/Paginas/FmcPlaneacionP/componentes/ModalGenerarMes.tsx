'use client';
// src/Paginas/FmcPlaneacionP/componentes/ModalGenerarMes.tsx
//
// Generación del mes siguiente en DOS pasos (la herramienta calcula, la
// persona decide): 1) DRY-RUN — revisa lo que haría (fechas corridas por
// domingo/festivo (sin cruzar de mes: si cruzaría, último día hábil),
// recortes de fin de mes, omitidas); 2) «Aplicar» crea las
// entregas (sin duplicar). Regla: mismo día del ANCLA (preservado); SÁBADO
// se despacha.

import { useCallback, useEffect, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import Swal from 'sweetalert2';
import { FaRedo } from 'react-icons/fa';
import { generarMesPlaneacion } from '@/Funciones/ApiPedidos/apiFmc';
import type { GenerarMesResultado } from '@/Funciones/ApiPedidos/apiFmc';
import { trackAccion } from '@/Funciones/telemetriaApp';
import '../../FmcPacientesP/estilos.css';
import '../estilos.css';

type Props = {
  abierto: boolean;
  mesBase: string;
  alCerrar: (cambio?: boolean) => void;
};

const ModalGenerarMes: React.FC<Props> = ({ abierto, mesBase, alCerrar }) => {
  const [resultado, setResultado] = useState<GenerarMesResultado | null>(null);
  const [cargando, setCargando] = useState(false);
  const [aplicando, setAplicando] = useState(false);

  const previsualizar = useCallback(async () => {
    setCargando(true);
    setResultado(null);
    try {
      setResultado(await generarMesPlaneacion({ mes_base: mesBase, aplicar: false }));
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error calculando el mes siguiente', 'error');
      alCerrar(false);
    } finally {
      setCargando(false);
    }
  }, [mesBase, alCerrar]);

  useEffect(() => {
    if (abierto) previsualizar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto, mesBase]);

  if (!abierto) return null;

  const etiquetaMes = (m: string) => format(parseISO(`${m}-01`), 'MMMM yyyy', { locale: es });

  const aplicar = async () => {
    const r = resultado?.resumen;
    const resp = await Swal.fire({
      title: `¿Crear ${r?.a_crear ?? 0} entregas de ${etiquetaMes(resultado?.mes_nuevo || '')}?`,
      html: 'Se crean solo las que faltan (las existentes no se tocan).<br/>'
          + `Quedan omitidas ${r?.omitidas_existentes ?? 0} (ya existen) y ${r?.omitidas_inactivos ?? 0} (pacientes inactivos).`,
      icon: 'question', showCancelButton: true,
      confirmButtonText: 'Crear entregas', cancelButtonText: 'Cancelar',
    });
    if (!resp.isConfirmed) return;
    setAplicando(true);
    try {
      const res = await generarMesPlaneacion({ mes_base: mesBase, aplicar: true });
      trackAccion('fmc_planeacion_generar_mes', { mes_base: mesBase, creadas: res.resumen.creadas ?? 0 });
      Swal.fire({
        title: 'Mes generado',
        html: `<b>${res.resumen.creadas ?? 0}</b> entregas creadas en ${etiquetaMes(res.mes_nuevo)}.`,
        icon: 'success',
      });
      alCerrar(true);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error creando el mes siguiente', 'error');
    } finally {
      setAplicando(false);
    }
  };

  const ajustadas = (resultado?.a_crear || []).filter(f => f.motivo);

  return (
    <div className="FP-overlay" onClick={e => { if (e.target === e.currentTarget) alCerrar(false); }}>
      <div className="FP-modal FPL-modalGenerar">
        <h3>✨ Generar {resultado ? etiquetaMes(resultado.mes_nuevo) : 'el mes siguiente'}</h3>
        <span className="FP-suave">
          Desde {etiquetaMes(mesBase)}: mismo día del mes (el día «ideal» de cada paciente se conserva aunque
          un mes lo recorte: un 31 vivido como 30 vuelve al 31). Si cae domingo o festivo colombiano se corre al
          siguiente día despachable (los SÁBADOS sí se despachan), SIEMPRE DENTRO del mes: si el corrido saldría
          del mes, queda en el último día hábil. Esto es una PREVISUALIZACIÓN: nada se ha guardado.
        </span>

        {cargando ? (
          <div className="FP-cargando">Calculando…</div>
        ) : resultado ? (
          <>
            <div className="FPL-genResumen">
              <span>Entregas de {etiquetaMes(mesBase)}: <b>{resultado.resumen.entregas_mes_base}</b></span>
              <span>A crear: <b>{resultado.resumen.a_crear}</b></span>
              <span>Omitidas (ya existen): <b>{resultado.resumen.omitidas_existentes}</b></span>
              <span>Omitidas (inactivos): <b>{resultado.resumen.omitidas_inactivos}</b></span>
              <span>Ajustadas por domingo/festivo/recorte: <b>{resultado.resumen.ajustadas_por_regla}</b></span>
            </div>

            {ajustadas.length > 0 && (
              <details className="FP-historial" open>
                <summary>Fechas que cambia la regla ({ajustadas.length}) — revise antes de aplicar</summary>
                <div className="FP-tablaWrap FP-tablaWrap--cambios">
                  <table className="FP-tabla FP-tabla--prog">
                    <thead><tr><th>Cédula</th><th>Fecha actual</th><th>Fecha nueva</th><th>Motivo</th></tr></thead>
                    <tbody>
                      {ajustadas.map((f, i) => (
                        <tr key={`${f.cedula}-${i}`}>
                          <td className="FP-tdCedula">{f.cedula}</td>
                          <td className="FP-tdFecha">{f.fecha_actual}</td>
                          <td className="FP-tdFecha"><b>{f.fecha_nueva}</b></td>
                          <td className="FP-tdNota">{f.motivo}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}

            {resultado.a_crear.length > ajustadas.length && (
              <details className="FP-historial">
                <summary>Todas las fechas a crear ({resultado.a_crear.length})</summary>
                <div className="FP-tablaWrap FP-tablaWrap--cambios">
                  <table className="FP-tabla FP-tabla--prog">
                    <thead><tr><th>Cédula</th><th>Fecha actual</th><th>Fecha nueva</th></tr></thead>
                    <tbody>
                      {resultado.a_crear.map((f, i) => (
                        <tr key={`${f.cedula}-${i}`}>
                          <td className="FP-tdCedula">{f.cedula}</td>
                          <td className="FP-tdFecha">{f.fecha_actual}</td>
                          <td className="FP-tdFecha">{f.fecha_nueva}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}

            {resultado.omitidas.length > 0 && (
              <details className="FP-historial">
                <summary>Omitidas ({resultado.omitidas.length})</summary>
                <div className="FP-tablaWrap FP-tablaWrap--cambios">
                  <table className="FP-tabla FP-tabla--prog">
                    <thead><tr><th>Cédula</th><th>Fecha calculada</th><th>Motivo</th></tr></thead>
                    <tbody>
                      {resultado.omitidas.map((f, i) => (
                        <tr key={`${f.cedula}-${i}`}>
                          <td className="FP-tdCedula">{f.cedula}</td>
                          <td className="FP-tdFecha">{f.fecha_nueva}</td>
                          <td className="FP-tdNota">{f.motivo}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}

            <div className="FP-modalPie">
              <button className="FP-btn" onClick={previsualizar} disabled={aplicando}>
                <FaRedo /> Recalcular
              </button>
              <button className="FP-btn" onClick={() => alCerrar(false)} disabled={aplicando}>Cerrar sin aplicar</button>
              <button className="FP-btn FP-btn--primario" onClick={aplicar}
                disabled={aplicando || resultado.resumen.a_crear === 0}>
                {aplicando ? 'Creando…' : resultado.resumen.a_crear === 0
                  ? 'Nada que crear' : `Crear ${resultado.resumen.a_crear} entregas`}
              </button>
            </div>
          </>
        ) : (
          <div className="FP-vacio"><b>No se pudo previsualizar.</b></div>
        )}
      </div>
    </div>
  );
};

export default ModalGenerarMes;

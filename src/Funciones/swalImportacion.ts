// src/Funciones/swalImportacion.ts
//
// (2026-12-14, noche) Swal compartido para las importaciones TODO-O-NADA del
// módulo FMC: el backend responde 422 con un `detail` ESTRUCTURADO cuando el
// archivo tiene filas con error o divipolas fuera del catálogo — y NO carga
// nada. Este helper dibuja el aviso (con botón de copiar al portapapeles) y
// devuelve true si el error fue manejado.

import Swal from 'sweetalert2';

type FilaError = { fila: number; cedula?: string; divipola?: string; detalle: string };

async function copiarAlPortapapeles(texto: string, btn: HTMLButtonElement) {
  try {
    await navigator.clipboard.writeText(texto);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = texto;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  btn.textContent = '✅ Copiado al portapapeles';
}

/** Si el error es una importación bloqueada (422 estructurado), muestra el
 *  Swal y devuelve true. Si no, devuelve false (el caller muestra su error). */
export const swalImportacionBloqueada = (err: any): boolean => {
  const detalle = err?.response?.data?.detail;
  if (!detalle || typeof detalle !== 'object') return false;

  // Caso 1: divipolas fuera del catálogo (chips + copiar una por línea).
  if (Array.isArray(detalle.divipolas_faltantes)) {
    const lista = detalle.divipolas_faltantes as string[];
    Swal.fire({
      title: `⚠️ Faltan ${detalle.cantidad} divipola${detalle.cantidad === 1 ? '' : 's'} en el catálogo`,
      html: `<div class="FP-swalResumen">${detalle.mensaje}</div>
             <div class="FP-swalDivipolas">${lista.map(d => `<span>${d}</span>`).join('')}</div>
             <button type="button" class="FP-btn FP-btn--copiar" id="FP-copiarFaltantes">📋 Copiar las ${lista.length}</button>`,
      icon: 'warning',
      confirmButtonText: 'Entendido',
      didOpen: () => {
        document.getElementById('FP-copiarFaltantes')?.addEventListener('click', (e) =>
          copiarAlPortapapeles(lista.join('\n'), e.currentTarget as HTMLButtonElement));
      },
    });
    return true;
  }

  // Caso 2: filas con error (cédula inválida/repetida, fecha mala, etc.).
  if (Array.isArray(detalle.errores)) {
    const filas = detalle.errores as FilaError[];
    const total = detalle.total_errores ?? filas.length;
    const filasHtml = filas.slice(0, 150).map(f =>
      `<div><b>Fila ${f.fila}</b> (${f.cedula || f.divipola || '—'}): ${f.detalle}</div>`).join('');
    const mas = total > 150 ? `<div>… y ${total - 150} más (use el botón de copiar para verlas todas)</div>` : '';
    Swal.fire({
      title: `⚠️ ${total} fila${total === 1 ? '' : 's'} con error — nada fue cargado`,
      html: `<div class="FP-swalResumen">${detalle.mensaje}</div>
             <div class="FP-swalErrores">${filasHtml}${mas}</div>
             <button type="button" class="FP-btn FP-btn--copiar" id="FP-copiarErrores">📋 Copiar las ${total} filas</button>`,
      icon: 'warning',
      confirmButtonText: 'Entendido',
      didOpen: () => {
        document.getElementById('FP-copiarErrores')?.addEventListener('click', (e) =>
          copiarAlPortapapeles(
            filas.map(f => `Fila ${f.fila}\t${f.cedula || f.divipola || '—'}\t${f.detalle}`).join('\n'),
            e.currentTarget as HTMLButtonElement));
      },
    });
    return true;
  }

  return false;
};

import { api } from "@/services/api";

export type ReciboSize = "A5" | "A6";

/**
 * Busca o PDF do recibo simples da ordem (JWT injetado pelo interceptor do axios,
 * mesmo padrão do download da Nota Fiscal) e abre em nova aba.
 *
 * A aba é aberta de forma SÍNCRONA no clique para não ser barrada pelo popup
 * blocker; se ainda assim for bloqueada, cai para download do arquivo.
 */
export async function abrirRecibo(orderId: number, size: ReciboSize): Promise<void> {
	const win = window.open("", "_blank");
	try {
		const res = await api.get(`/orders/${orderId}/receipt.pdf`, {
			params: { size },
			responseType: "blob",
		});
		const url = URL.createObjectURL(new Blob([res.data], { type: "application/pdf" }));

		if (win && !win.closed) {
			win.location.href = url;
		} else {
			// Popup bloqueado: baixa o arquivo como alternativa.
			const a = document.createElement("a");
			a.href = url;
			a.download = `recibo-ordem-${orderId}.pdf`;
			document.body.appendChild(a);
			a.click();
			a.remove();
		}
		// A aba já carregou o PDF — libera o object URL depois de um tempo.
		setTimeout(() => URL.revokeObjectURL(url), 60000);
	} catch (e) {
		if (win && !win.closed) win.close();
		throw e;
	}
}

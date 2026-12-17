import React, { useEffect, useRef, useState } from "react";
import { Printer, Loader2 } from "lucide-react";
import { abrirRecibo, ReciboSize } from "./recibo";

interface ReciboButtonProps {
	orderId: number;
	/** `icon` = só ícone (coluna AÇÕES apertada); `inline` = botão rotulado "Recibo". */
	variant?: "icon" | "inline";
	className?: string;
}

/**
 * Botão "Imprimir recibo simples" de uma ordem. Ao clicar, abre um menu com as
 * duas opções de papel (A5 / A6 deitado) e gera o PDF (nova aba). Só leitura —
 * não altera nada na ordem. Usado na lista de Ordens (coluna AÇÕES e linha
 * expandida) e na tela de edição.
 */
export function ReciboButton({ orderId, variant = "icon", className = "" }: ReciboButtonProps) {
	const [aberto, setAberto] = useState(false);
	const [carregando, setCarregando] = useState<ReciboSize | null>(null);
	const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
	const rootRef = useRef<HTMLDivElement>(null);
	const btnRef = useRef<HTMLButtonElement>(null);

	// Fecha ao clicar fora, ao rolar ou redimensionar — o menu é posicionado em
	// coordenadas fixas (evita ser cortado pelo overflow da tabela).
	useEffect(() => {
		if (!aberto) return;
		const onDown = (ev: MouseEvent) => {
			if (rootRef.current && !rootRef.current.contains(ev.target as Node)) setAberto(false);
		};
		const fechar = () => setAberto(false);
		document.addEventListener("mousedown", onDown);
		window.addEventListener("scroll", fechar, true);
		window.addEventListener("resize", fechar);
		return () => {
			document.removeEventListener("mousedown", onDown);
			window.removeEventListener("scroll", fechar, true);
			window.removeEventListener("resize", fechar);
		};
	}, [aberto]);

	const ocupado = carregando !== null;

	const alternar = (e: React.MouseEvent) => {
		e.stopPropagation();
		if (ocupado) return;
		if (aberto) {
			setAberto(false);
			return;
		}
		const r = btnRef.current?.getBoundingClientRect();
		if (r) setPos({ top: r.bottom + 4, left: r.right });
		setAberto(true);
	};

	const escolher = async (e: React.MouseEvent, size: ReciboSize) => {
		e.stopPropagation();
		setAberto(false);
		setCarregando(size);
		try {
			await abrirRecibo(orderId, size);
		} catch {
			alert("Não foi possível gerar o recibo. Tente novamente.");
		} finally {
			setCarregando(null);
		}
	};

	return (
		<div ref={rootRef} className={`relative inline-block ${className}`}>
			{variant === "icon" ? (
				<button
					ref={btnRef}
					onClick={alternar}
					disabled={ocupado}
					title="Imprimir recibo"
					className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-[6px] transition disabled:opacity-50"
				>
					{ocupado ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
				</button>
			) : (
				<button
					ref={btnRef}
					onClick={alternar}
					disabled={ocupado}
					className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-2xs font-bold rounded-lg border border-slate-200 text-slate-600 hover:text-indigo-600 hover:border-indigo-200 hover:bg-indigo-50 transition disabled:opacity-50"
				>
					{ocupado ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" />}
					Recibo
				</button>
			)}

			{aberto && pos && (
				<div
					className="fixed z-50 -translate-x-full bg-white rounded-lg border border-slate-200 shadow-lg py-1 min-w-[128px]"
					style={{ top: pos.top, left: pos.left }}
					onClick={(e) => e.stopPropagation()}
				>
					<div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">
						Imprimir recibo
					</div>
					{(["A5", "A6"] as ReciboSize[]).map((s) => (
						<button
							key={s}
							onClick={(e) => escolher(e, s)}
							className="w-full text-left px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-indigo-50 hover:text-indigo-600 transition flex items-center justify-between gap-3"
						>
							<span>{s} deitado</span>
							<span className="text-[10px] text-slate-400">
								{s === "A5" ? "210×148" : "148×105"}
							</span>
						</button>
					))}
				</div>
			)}
		</div>
	);
}

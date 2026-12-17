import React, { useEffect, useMemo, useState } from "react";
import { api } from "@/services/api";
import {
	Button,
	Modal,
	Field,
	Input,
	Select,
	Textarea,
	PageHeader,
	PageLoader,
	useToast,
	useConfirm,
} from "@/components/ui";
import { Plus, ChevronUp, ChevronDown, Pencil, Trash2, Inbox } from "lucide-react";

interface Demanda {
	id: number;
	codigo?: string;
	titulo: string;
	resumo?: string;
	descricao?: string;
	categoria?: string;
	status: string;
	prioridade: number;
	tamanho?: string;
	dependencias?: string;
	observacoes?: string;
}

const STATUS_META: Record<string, { label: string; pill: string; weight: number }> = {
	EM_ANDAMENTO: { label: "Em andamento", pill: "bg-blue-50 text-blue-700 border-blue-200", weight: 0 },
	PENDENTE: { label: "Pendente", pill: "bg-orange-50 text-orange-700 border-orange-200", weight: 1 },
	BLOQUEADO: { label: "Bloqueado", pill: "bg-red-50 text-red-700 border-red-200", weight: 2 },
	CONCLUIDO: { label: "Concluído", pill: "bg-emerald-50 text-emerald-700 border-emerald-200", weight: 3 },
};
const STATUS_ORDER = ["PENDENTE", "EM_ANDAMENTO", "BLOQUEADO", "CONCLUIDO"];

const TAMANHO_META: Record<string, { label: string; cls: string }> = {
	PEQUENO: { label: "P", cls: "bg-emerald-50 text-emerald-600" },
	MEDIO: { label: "M", cls: "bg-amber-50 text-amber-600" },
	GRANDE: { label: "G", cls: "bg-red-50 text-red-600" },
};

// Ordena por peso de status (ativas → bloqueadas → concluídas) e, dentro de
// cada grupo, por prioridade. Como os mesmos status ficam contíguos, as setas
// ↑↓ sempre trocam a prioridade com um vizinho do mesmo status.
function ordenar(list: Demanda[]): Demanda[] {
	return [...list].sort((a, b) => {
		const wa = STATUS_META[a.status]?.weight ?? 1;
		const wb = STATUS_META[b.status]?.weight ?? 1;
		if (wa !== wb) return wa - wb;
		if (a.prioridade !== b.prioridade) return a.prioridade - b.prioridade;
		return a.id - b.id;
	});
}

export function DemandasModule() {
	const toast = useToast();
	const confirm = useConfirm();
	const [demandas, setDemandas] = useState<Demanda[]>([]);
	const [loading, setLoading] = useState(true);
	const [filtro, setFiltro] = useState<string>("TODAS");
	const [expandida, setExpandida] = useState<number | null>(null);
	const [editando, setEditando] = useState<Demanda | null>(null);
	const [modalAberto, setModalAberto] = useState(false);
	const [salvando, setSalvando] = useState(false);

	const carregar = async () => {
		try {
			const res = await api.get("/demandas");
			setDemandas(res.data);
		} catch {
			toast.error("Erro ao carregar demandas");
		} finally {
			setLoading(false);
		}
	};
	useEffect(() => {
		carregar();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const ordenadas = useMemo(() => ordenar(demandas), [demandas]);
	const visiveis = useMemo(
		() => (filtro === "TODAS" ? ordenadas : ordenadas.filter((d) => d.status === filtro)),
		[ordenadas, filtro]
	);
	const contagem = useMemo(() => {
		const c: Record<string, number> = {};
		for (const d of demandas) c[d.status] = (c[d.status] || 0) + 1;
		return c;
	}, [demandas]);

	// Reordena trocando a prioridade com o vizinho do mesmo status (otimista).
	const mover = async (d: Demanda, dir: -1 | 1) => {
		const grupo = ordenadas.filter((x) => x.status === d.status);
		const idx = grupo.findIndex((x) => x.id === d.id);
		const alvo = grupo[idx + dir];
		if (!alvo) return;
		setDemandas((prev) =>
			prev.map((x) => {
				if (x.id === d.id) return { ...x, prioridade: alvo.prioridade };
				if (x.id === alvo.id) return { ...x, prioridade: d.prioridade };
				return x;
			})
		);
		try {
			await api.put("/demandas/ordem", {
				ordem: [
					{ id: d.id, prioridade: alvo.prioridade },
					{ id: alvo.id, prioridade: d.prioridade },
				],
			});
		} catch {
			toast.error("Erro ao reordenar");
			carregar();
		}
	};

	const mudarStatus = async (d: Demanda, status: string) => {
		setDemandas((prev) => prev.map((x) => (x.id === d.id ? { ...x, status } : x)));
		try {
			await api.put(`/demandas/${d.id}`, { status });
		} catch {
			toast.error("Erro ao mudar status");
			carregar();
		}
	};

	const excluir = async (d: Demanda) => {
		const ok = await confirm({
			title: "Excluir demanda",
			message: `Remover "${d.titulo}"? Esta ação não pode ser desfeita.`,
			confirmLabel: "Excluir",
			cancelLabel: "Cancelar",
			danger: true,
		});
		if (!ok) return;
		try {
			await api.delete(`/demandas/${d.id}`);
			setDemandas((prev) => prev.filter((x) => x.id !== d.id));
			toast.success("Demanda removida");
		} catch {
			toast.error("Erro ao remover");
		}
	};

	const salvar = async (form: Partial<Demanda>) => {
		setSalvando(true);
		try {
			if (editando) {
				const res = await api.put(`/demandas/${editando.id}`, form);
				setDemandas((prev) => prev.map((x) => (x.id === editando.id ? res.data : x)));
				toast.success("Demanda atualizada");
			} else {
				const res = await api.post("/demandas", form);
				setDemandas((prev) => [...prev, res.data]);
				toast.success("Demanda criada");
			}
			setModalAberto(false);
		} catch {
			toast.error("Erro ao salvar demanda");
		} finally {
			setSalvando(false);
		}
	};

	if (loading) return <PageLoader />;

	const chip = (val: string, label: string) => (
		<button
			key={val}
			onClick={() => setFiltro(val)}
			className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
				filtro === val
					? "bg-slate-800 text-white border-slate-800"
					: "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
			}`}
		>
			{label}
		</button>
	);

	const renderItem = (d: Demanda) => {
		const st = STATUS_META[d.status] || STATUS_META.PENDENTE;
		const tm = TAMANHO_META[d.tamanho || "MEDIO"];
		const aberto = expandida === d.id;
		const grupo = ordenadas.filter((x) => x.status === d.status);
		const idx = grupo.findIndex((x) => x.id === d.id);
		const podeSubir = idx > 0;
		const podeDescer = idx < grupo.length - 1;
		const concluida = d.status === "CONCLUIDO";
		return (
			<div
				key={d.id}
				className={`bg-white rounded-xl border border-slate-200 shadow-sm ${concluida ? "opacity-70" : ""}`}
			>
				<div className="flex items-start gap-3 p-3">
					<div className="flex flex-col items-center pt-0.5">
						<button
							disabled={!podeSubir}
							onClick={() => mover(d, -1)}
							title="Subir prioridade"
							className="p-0.5 text-slate-300 hover:text-indigo-600 disabled:opacity-30 disabled:hover:text-slate-300"
						>
							<ChevronUp className="w-4 h-4" />
						</button>
						<button
							disabled={!podeDescer}
							onClick={() => mover(d, 1)}
							title="Descer prioridade"
							className="p-0.5 text-slate-300 hover:text-indigo-600 disabled:opacity-30 disabled:hover:text-slate-300"
						>
							<ChevronDown className="w-4 h-4" />
						</button>
					</div>

					<div className="flex-1 min-w-0 cursor-pointer" onClick={() => setExpandida(aberto ? null : d.id)}>
						<div className="flex items-center gap-2 flex-wrap">
							{d.codigo && <span className="font-mono text-2xs text-ink-faint">#{d.codigo}</span>}
							<span
								className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide border ${st.pill}`}
							>
								{st.label}
							</span>
							{tm && (
								<span
									className={`inline-flex items-center justify-center w-5 h-5 rounded text-[10px] font-bold ${tm.cls}`}
									title={`Tamanho: ${d.tamanho}`}
								>
									{tm.label}
								</span>
							)}
							{d.categoria && (
								<span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-600">
									{d.categoria}
								</span>
							)}
							{d.dependencias && <span className="text-[10px] text-slate-400">dep: {d.dependencias}</span>}
						</div>
						<h4 className={`text-sm font-bold text-ink mt-1 ${concluida ? "line-through decoration-slate-300" : ""}`}>
							{d.titulo}
						</h4>
						{d.resumo && <p className="text-xs text-ink-muted mt-0.5 line-clamp-2">{d.resumo}</p>}
						{aberto && (
							<div className="mt-2 space-y-2 text-xs">
								{d.descricao && <p className="text-slate-600 leading-relaxed">{d.descricao}</p>}
								{d.observacoes && (
									<div className="bg-amber-50 border border-amber-100 rounded-lg p-2 text-amber-800">
										<strong>Obs:</strong> {d.observacoes}
									</div>
								)}
							</div>
						)}
					</div>

					<div className="flex items-center gap-1 flex-shrink-0" onClick={(e) => e.stopPropagation()}>
						<select
							value={d.status}
							onChange={(e) => mudarStatus(d, e.target.value)}
							className="text-[11px] border border-slate-200 rounded-md px-1.5 py-1 text-slate-600 bg-white"
						>
							{STATUS_ORDER.map((s) => (
								<option key={s} value={s}>
									{STATUS_META[s].label}
								</option>
							))}
						</select>
						<button
							onClick={() => {
								setEditando(d);
								setModalAberto(true);
							}}
							title="Editar"
							className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg"
						>
							<Pencil className="w-4 h-4" />
						</button>
						<button
							onClick={() => excluir(d)}
							title="Excluir"
							className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg"
						>
							<Trash2 className="w-4 h-4" />
						</button>
					</div>
				</div>
			</div>
		);
	};

	return (
		<div className="space-y-4">
			<PageHeader
				title="Demandas"
				subtitle="Fila de pedidos e ordem de prioridade"
				actions={
					<Button
						icon={<Plus className="w-4 h-4" />}
						onClick={() => {
							setEditando(null);
							setModalAberto(true);
						}}
					>
						Nova demanda
					</Button>
				}
			/>

			<div className="flex flex-wrap gap-2">
				{chip("TODAS", `Todas (${demandas.length})`)}
				{STATUS_ORDER.map((s) => chip(s, `${STATUS_META[s].label} (${contagem[s] || 0})`))}
			</div>

			{visiveis.length === 0 ? (
				<div className="flex flex-col items-center justify-center py-16 text-center text-ink-faint">
					<Inbox className="w-10 h-10 mb-2 text-slate-300" />
					<p className="text-sm font-medium">Nenhuma demanda neste filtro</p>
				</div>
			) : (
				<div className="space-y-2">{visiveis.map(renderItem)}</div>
			)}

			{modalAberto && (
				<DemandaModal
					demanda={editando}
					salvando={salvando}
					onClose={() => setModalAberto(false)}
					onSave={salvar}
				/>
			)}
		</div>
	);
}

function DemandaModal({
	demanda,
	salvando,
	onClose,
	onSave,
}: {
	demanda: Demanda | null;
	salvando: boolean;
	onClose: () => void;
	onSave: (form: Partial<Demanda>) => void;
}) {
	const [form, setForm] = useState({
		codigo: demanda?.codigo || "",
		titulo: demanda?.titulo || "",
		resumo: demanda?.resumo || "",
		descricao: demanda?.descricao || "",
		categoria: demanda?.categoria || "",
		status: demanda?.status || "PENDENTE",
		tamanho: demanda?.tamanho || "MEDIO",
		dependencias: demanda?.dependencias || "",
		observacoes: demanda?.observacoes || "",
	});
	const set = (k: string, v: string) => setForm((prev) => ({ ...prev, [k]: v }));
	const submeter = () => {
		if (!form.titulo.trim()) return;
		onSave(form);
	};

	return (
		<Modal
			isOpen
			onClose={onClose}
			size="lg"
			title={demanda ? `Editar demanda${demanda.codigo ? ` #${demanda.codigo}` : ""}` : "Nova demanda"}
			footer={
				<div className="flex justify-end gap-2">
					<Button variant="ghost" onClick={onClose}>
						Cancelar
					</Button>
					<Button onClick={submeter} loading={salvando} disabled={!form.titulo.trim()}>
						Salvar
					</Button>
				</div>
			}
		>
			<div className="space-y-3">
				<div className="grid grid-cols-2 gap-3">
					<Field label="Código">
						<Input value={form.codigo} onChange={(e) => set("codigo", e.target.value)} placeholder="ex.: 011" />
					</Field>
					<Field label="Categoria">
						<Input
							value={form.categoria}
							onChange={(e) => set("categoria", e.target.value)}
							placeholder="Pagamentos, Dashboard…"
						/>
					</Field>
				</div>
				<Field label="Título" required>
					<Input value={form.titulo} onChange={(e) => set("titulo", e.target.value)} />
				</Field>
				<Field label="Resumo">
					<Textarea rows={2} value={form.resumo} onChange={(e) => set("resumo", e.target.value)} />
				</Field>
				<Field label="Descrição">
					<Textarea rows={4} value={form.descricao} onChange={(e) => set("descricao", e.target.value)} />
				</Field>
				<div className="grid grid-cols-3 gap-3">
					<Field label="Status">
						<Select value={form.status} onChange={(e) => set("status", e.target.value)}>
							{STATUS_ORDER.map((s) => (
								<option key={s} value={s}>
									{STATUS_META[s].label}
								</option>
							))}
						</Select>
					</Field>
					<Field label="Tamanho">
						<Select value={form.tamanho} onChange={(e) => set("tamanho", e.target.value)}>
							<option value="PEQUENO">Pequeno</option>
							<option value="MEDIO">Médio</option>
							<option value="GRANDE">Grande</option>
						</Select>
					</Field>
					<Field label="Dependências">
						<Input
							value={form.dependencias}
							onChange={(e) => set("dependencias", e.target.value)}
							placeholder="003,004"
						/>
					</Field>
				</div>
				<Field label="Observações">
					<Textarea rows={2} value={form.observacoes} onChange={(e) => set("observacoes", e.target.value)} />
				</Field>
			</div>
		</Modal>
	);
}

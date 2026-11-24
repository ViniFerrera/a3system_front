import React, { useMemo, useState } from "react";
import { Modal, Button, Field, Input, Select, useToast } from "@/components/ui";
import { useLoading } from "@/components/ui/LoadingOverlay";
import { Plus, Trash2, Save } from "lucide-react";
import { EscolaApi, type ServicoPayload } from "@/services/escolaApi";
import type { InstituicaoPreco } from "@/types";

export interface ServicoEmEdicao {
	categoria: string;
	label: string;
	linhas: InstituicaoPreco[];
}

interface Props {
	isOpen: boolean;
	onClose: () => void;
	instId: number;
	servico?: ServicoEmEdicao | null; // ausente = criar
	onSalvo: () => void;
}

interface LinhaVar {
	tamanho: string;
	cor: string;
	valor: string;
}

const isPresente = (v?: string) => !!v && v !== "-";
const linhaVazia = (): LinhaVar => ({ tamanho: "", cor: "", valor: "" });

export const EscolaServicoModal: React.FC<Props> = ({ isOpen, onClose, instId, servico, onSalvo }) => {
	const toast = useToast();
	const loading = useLoading();
	const editando = !!servico;

	// Estado inicial derivado do serviço em edição (ou vazio para criação).
	const inicial = useMemo(() => {
		if (servico?.linhas?.length) {
			const temTamanho = servico.linhas.some((l) => isPresente(l.tamanho));
			const temCor = servico.linhas.some((l) => isPresente(l.cor));
			const variacoes = servico.linhas.map((l) => ({
				tamanho: isPresente(l.tamanho) ? String(l.tamanho) : "",
				cor: isPresente(l.cor) ? String(l.cor) : "",
				valor: Number(l.valor_unitario || 0).toFixed(2),
			}));
			return { nome: servico.label, temTamanho, temCor, variacoes };
		}
		return { nome: "", temTamanho: false, temCor: false, variacoes: [linhaVazia()] };
		// Recalcula quando muda o alvo (o modal é keyed por categoria no pai).
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [servico?.categoria]);

	const [nome, setNome] = useState(inicial.nome);
	const [temTamanho, setTemTamanho] = useState(inicial.temTamanho);
	const [temCor, setTemCor] = useState(inicial.temCor);
	const [variacoes, setVariacoes] = useState<LinhaVar[]>(inicial.variacoes);
	const [salvando, setSalvando] = useState(false);

	const multi = temTamanho || temCor; // com característica → permite várias variações

	const setVar = (i: number, patch: Partial<LinhaVar>) =>
		setVariacoes((prev) => prev.map((v, idx) => (idx === i ? { ...v, ...patch } : v)));

	const addVar = () => setVariacoes((p) => [...p, linhaVazia()]);
	const removeVar = (i: number) => setVariacoes((p) => (p.length > 1 ? p.filter((_, idx) => idx !== i) : p));

	// Ao exibir só valor único (sem característica), usa a 1ª linha.
	const linhas = multi ? variacoes : variacoes.slice(0, 1);

	const salvar = async () => {
		const label = nome.trim();
		if (!label) return toast.error("Informe o nome do serviço.");
		if (linhas.length === 0) return toast.error("Adicione ao menos uma variação.");
		for (const v of linhas) {
			if (!(Number(v.valor) > 0)) return toast.error("Toda variação precisa de um valor maior que zero.");
			if (temTamanho && !v.tamanho.trim()) return toast.error("Preencha o tamanho de todas as variações.");
			if (temCor && !v.cor.trim()) return toast.error("Selecione a cor de todas as variações.");
		}

		const payload: ServicoPayload = {
			label,
			variacoes: linhas.map((v) => ({
				tamanho: temTamanho ? v.tamanho.trim() : undefined,
				cor: temCor ? v.cor.trim() : undefined,
				valor_unitario: Number(v.valor),
			})),
		};

		setSalvando(true);
		loading.show(editando ? "Salvando serviço..." : "Criando serviço...");
		try {
			if (editando && servico) {
				await EscolaApi.editarServico(instId, servico.categoria, payload);
				toast.success("Serviço atualizado.");
			} else {
				await EscolaApi.criarServico(instId, payload);
				toast.success("Serviço criado.");
			}
			onSalvo();
		} catch (e: any) {
			toast.error(e?.response?.data?.error || "Erro ao salvar serviço.");
		} finally {
			setSalvando(false);
			loading.hide();
		}
	};

	return (
		<Modal
			isOpen={isOpen}
			onClose={onClose}
			size="md"
			title={editando ? "Editar serviço" : "Criar serviço"}
			footer={
				<div className="flex justify-end gap-2">
					<Button variant="secondary" onClick={onClose}>Cancelar</Button>
					<Button icon={<Save className="w-4 h-4" />} loading={salvando} onClick={salvar}>
						{editando ? "Salvar" : "Criar serviço"}
					</Button>
				</div>
			}
		>
			<div className="space-y-4">
				<Field label="Nome do serviço" required>
					<Input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Laminação especial" autoFocus />
				</Field>

				<div className="flex flex-wrap gap-4">
					<label className="flex items-center gap-2 text-sm text-ink cursor-pointer select-none">
						<input type="checkbox" checked={temTamanho} onChange={(e) => setTemTamanho(e.target.checked)}
							className="w-4 h-4 rounded border-slate-300 text-primary-600 focus:ring-primary-200" />
						Tem tamanho
					</label>
					<label className="flex items-center gap-2 text-sm text-ink cursor-pointer select-none">
						<input type="checkbox" checked={temCor} onChange={(e) => setTemCor(e.target.checked)}
							className="w-4 h-4 rounded border-slate-300 text-primary-600 focus:ring-primary-200" />
						Tem cor
					</label>
				</div>

				<div className="space-y-2">
					<div className="flex items-center justify-between">
						<p className="text-2xs font-bold text-ink-muted uppercase">
							{multi ? "Variações" : "Preço"}
						</p>
						{multi && (
							<Button size="sm" variant="subtle" icon={<Plus className="w-3.5 h-3.5" />} onClick={addVar}>
								Adicionar variação
							</Button>
						)}
					</div>

					{linhas.map((v, i) => (
						<div key={i} className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-end bg-slate-50 rounded-xl p-2.5">
							{temTamanho && (
								<div className="sm:col-span-4">
									<Field label="Tamanho">
										<Input value={v.tamanho} onChange={(e) => setVar(i, { tamanho: e.target.value })} placeholder="A4, A3…" />
									</Field>
								</div>
							)}
							{temCor && (
								<div className="sm:col-span-4">
									<Field label="Cor">
										<Select value={v.cor} onChange={(e) => setVar(i, { cor: e.target.value })}>
											<option value="">—</option>
											<option value="PB">P&B</option>
											<option value="COLOR">Color</option>
										</Select>
									</Field>
								</div>
							)}
							<div className={multi ? "sm:col-span-3" : "sm:col-span-10"}>
								<Field label="Valor (R$)">
									<Input type="number" min="0" step="0.01" value={v.valor}
										onChange={(e) => setVar(i, { valor: e.target.value })} placeholder="0,00" />
								</Field>
							</div>
							{multi && (
								<div className="sm:col-span-1 flex justify-end">
									<Button size="sm" variant="ghost" icon={<Trash2 className="w-3.5 h-3.5" />}
										onClick={() => removeVar(i)} disabled={linhas.length === 1} />
								</div>
							)}
						</div>
					))}
				</div>
			</div>
		</Modal>
	);
};

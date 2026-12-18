import React, { useState, useMemo, useEffect, useRef } from "react";
import { ArrowLeft, Plus, X } from "lucide-react";
import { Order, Client, PriceRule, CartaoTaxas } from "@/types";
import { Utils } from "@/utils";
import { api } from "@/services/api";
import { useLoading } from "@/components/ui/LoadingOverlay";
import { useToast } from "@/components/ui/Toast";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Button } from "@/components/ui/Button";
import { Input, Select, Textarea } from "@/components/ui/Field";
import { ItemGrid } from "./ItemGrid";
import { SearchableSelect } from "./SearchableSelect";
import { SuggestionCards } from "./SuggestionCards";
import { ProgressRail, Etapa, EtapaId } from "./ProgressRail";
import { OrderPreset, RecentItem } from "./presetTypes";
import { EditableItem, toEditableItem, createEmptyItem } from "./itemOptions";
import { ReciboButton } from "./ReciboButton";

interface Machine {
	id: number;
	nome: string;
	tipo: string;
}

// Limite por arquivo. O servidor recusa acima disso; validar aqui evita
// esperar um upload de 40MB só para receber erro.
const MAX_FILE_MB = 25;
const EXT_PERMITIDAS = [
	"pdf", "jpg", "jpeg", "png", "gif", "webp", "svg", "ai", "cdr", "psd", "eps",
	"doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "zip", "rar",
];

/** Estado do formulário que decide se há algo a perder ao trocar de ordem. */
export interface RascunhoState {
	formData: Partial<Order>;
	gridItems: EditableItem[];
	filesToUpload: File[];
}

// Rascunho é qualquer coisa que o usuário já tenha preenchido. Fica fora do
// componente para os dois caminhos de descarte (sair da página e "nova ordem"
// vinda da topbar/paleta) usarem exatamente a mesma régua.
export const temRascunho = (estado: RascunhoState) =>
	!!estado.formData.cliente_id ||
	!!estado.formData.descricao ||
	estado.gridItems.some((i) => i.servico) ||
	estado.filesToUpload.length > 0;

// Defaults de ordem nova: 99,5% das ordens são PAGO e 63,2% em PIX.
// Aplicam-se só à criação — edição preserva o que está gravado.
const DEFAULT_NEW_ORDER: Partial<Order> = {
	cliente_id: 0,
	descricao: "",
	items: [],
	anexos: [],
	status_pagamento: "PAGO",
	forma_pagamento: "PIX",
	taxa_extra: 0,
	desconto_pontual: 0,
	nota_fiscal: false,
};

/**
 * Normaliza a resposta do servidor para o formato que a lista consome.
 * Vive aqui porque quem grava a ordem é esta página; `Orders.tsx` importa a
 * mesma função para o refresh manual e para a troca de status.
 */
export const sanitizeOrderResponse = (data: any): Order => {
	return {
		...data,
		id: Number(data.id),
		items:
			typeof data.items === "string"
				? JSON.parse(data.items)
				: data.items || [],
		anexos:
			typeof data.anexos === "string"
				? JSON.parse(data.anexos)
				: data.anexos || [],
		total: Number(data.total || 0),
		cliente_id: Number(data.cliente_id || 0),
		cliente_nome: data.cliente_nome || "Cliente",
		status: data.status || "ABERTA",
		taxa_extra: Number(data.taxa_extra || 0),
	};
};

/** Itens da ordem podem chegar como JSON string do banco. */
const parseItens = (order: Order): any[] =>
	typeof order.items === "string" ? JSON.parse(order.items) : order.items || [];

const parseAnexos = (order: Order): any[] =>
	typeof order.anexos === "string" ? JSON.parse(order.anexos) : order.anexos || [];

interface OrderFormPageProps {
	/** Ordem em edição; ausente significa criação. */
	editingOrder: Order | null;
	clients: Client[];
	priceTable: PriceRule[];
	machines: Machine[];
	presets: OrderPreset[];
	/** Pedido 007: config de taxas de cartão por bandeira × parcelas. */
	cartaoTaxas: CartaoTaxas;
	onCancel: () => void;
	/** Grava e sai para a lista. */
	onSaved: (order: Order, modo: "criado" | "editado") => void;
	/** Grava e permanece na página, com formulário limpo. */
	onSavedAndNew: (order: Order) => void;
	onQuickClient: () => void;
	onManagePresets: () => void;
	/**
	 * True enquanto um dos modais auxiliares (cliente rápido, pré-definições,
	 * taxa) está por cima. Congela os atalhos: sem isso, um Ctrl+Enter digitado
	 * dentro deles gravava a ordem por baixo e deixava o diálogo órfão.
	 */
	atalhosBloqueados?: boolean;
	/**
	 * Espelho do rascunho para o pai consultar antes de descartar a página
	 * (o sinal de "nova ordem" da topbar/paleta). Escrito por efeito a cada
	 * render, para não obrigar o pai a re-renderizar por tecla digitada.
	 */
	rascunhoRef?: React.MutableRefObject<RascunhoState | null>;
	/** Cliente recém-criado no modal rápido; o nonce reaplica o mesmo id. */
	clienteRapidoCriado?: { id: number; nonce: number } | null;
}

/**
 * Formulário de ordem em página própria — criação e edição.
 *
 * `formData`, `gridItems`, `filesToUpload`, `isSaving` e `formErrors` vivem
 * aqui de propósito: enquanto moravam no módulo junto da lista, cada tecla
 * digitada reconstruía as até 100 linhas da tabela.
 */
export const OrderFormPage = ({
	editingOrder,
	clients,
	priceTable,
	machines,
	presets,
	cartaoTaxas,
	onCancel,
	onSaved,
	onSavedAndNew,
	onQuickClient,
	onManagePresets,
	atalhosBloqueados = false,
	rascunhoRef,
	clienteRapidoCriado = null,
}: OrderFormPageProps) => {
	const loading = useLoading();
	const toast = useToast();
	const confirm = useConfirm();

	// --- FORM STATE ---
	// Data em hora local (sem sufixo Z): o banco guarda hora local e
	// toISOString() faria a ordem criada após as 21h nascer com a data de amanhã.
	const [formData, setFormData] = useState<Partial<Order>>(() =>
		editingOrder
			? {
					...editingOrder,
					items: parseItens(editingOrder),
					anexos: parseAnexos(editingOrder),
					taxa_extra: editingOrder.taxa_extra || 0,
			  }
			: { ...DEFAULT_NEW_ORDER, data: Utils.localIsoNow(), data_pagamento: Utils.localIsoNow() }
	);

	// Pedidos 003/004: ordem já paga com mais de 1 recebimento abre o editor de
	// formas divididas; senão, o fluxo simples (uma forma + data).
	const [pagamentoDividido, setPagamentoDividido] = useState(
		() => !!(editingOrder?.recebimentos && editingOrder.recebimentos.length > 1)
	);

	// Pedido 007: bandeira/parcelas do cartão. Em edição, relê o snapshot do
	// recebimento de cartão (não recalcula pela config nova — preserva a época).
	const recCartaoInicial = (editingOrder?.recebimentos || []).find(
		(r) => r.bandeira || r.forma === "DEBITO" || r.forma === "CREDITO"
	);
	const bandeirasAtivas = (cartaoTaxas?.bandeiras || []).filter((b) => b.ativo);
	const [cartaoBandeira, setCartaoBandeira] = useState<string>(
		() => recCartaoInicial?.bandeira || bandeirasAtivas[0]?.nome || ""
	);
	const [cartaoParcelas, setCartaoParcelas] = useState<number>(
		() => recCartaoInicial?.parcelas || 1
	);

	// Itens da ordem em edição. Fonte única da grade — substitui o antigo par
	// "tempItem + formData.items só-leitura".
	//
	// Ordem nova nasce com uma linha: poupa um clique em toda ordem — e ordens
	// de item único são 61,9% do histórico. Linha em branco não vira item:
	// handleSave filtra por `i.servico`.
	const [gridItems, setGridItems] = useState<EditableItem[]>(() =>
		editingOrder
			? parseItens(editingOrder).map((i: any) => toEditableItem(i, priceTable))
			: [createEmptyItem()]
	);

	const [filesToUpload, setFilesToUpload] = useState<File[]>([]);

	// Trava de gravação: impede o segundo clique enquanto o POST está em voo.
	const [isSaving, setIsSaving] = useState(false);
	const [formErrors, setFormErrors] = useState<{ cliente?: string }>({});

	const [recentes, setRecentes] = useState<RecentItem[]>([]);

	// Subtotal dos itens da grade, antes de desconto e taxa.
	const gridSubtotal = useMemo(
		() => gridItems.reduce((acc, i) => acc + (i.total || 0), 0),
		[gridItems]
	);

	// Valor final da ordem (subtotal após desconto + taxa extra). Fica no escopo
	// do render porque o editor de Recebimentos (Pedidos 003/004) precisa dele
	// para calcular "restante"; o handleSave recomputa o mesmo valor para gravar.
	const totalOrdem = useMemo(
		() =>
			gridSubtotal * (1 - (formData.desconto_pontual || 0) / 100) +
			(formData.taxa_extra || 0),
		[gridSubtotal, formData.desconto_pontual, formData.taxa_extra]
	);

	// Pedido 007: forma de cartão + percentual resolvido pela bandeira/parcelas
	// selecionadas. Débito usa 1 percentual; crédito varia por parcela.
	const formaCartao =
		formData.forma_pagamento === "DEBITO" || formData.forma_pagamento === "CREDITO";
	const bandeiraSel =
		bandeirasAtivas.find((b) => b.nome === cartaoBandeira) || bandeirasAtivas[0];
	const percentualCartao = useMemo(() => {
		if (!formaCartao || !bandeiraSel) return 0;
		if (formData.forma_pagamento === "DEBITO") return Number(bandeiraSel.debito) || 0;
		return Number(bandeiraSel.credito?.[String(cartaoParcelas)]) || 0;
	}, [formaCartao, bandeiraSel, formData.forma_pagamento, cartaoParcelas]);
	// Base da taxa: subtotal após desconto (a taxa não incide sobre ela mesma).
	const baseCartao = gridSubtotal * (1 - (formData.desconto_pontual || 0) / 100);
	const taxaCartao = formaCartao ? Number(((baseCartao * percentualCartao) / 100).toFixed(2)) : 0;

	// Cliente criado no modal rápido entra no formulário sem o usuário procurar.
	useEffect(() => {
		if (!clienteRapidoCriado) return;
		setFormData((prev) => ({ ...prev, cliente_id: clienteRapidoCriado.id }));
		setFormErrors({});
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [clienteRapidoCriado?.nonce]);

	// Sugestões do histórico do cliente. Refaz a cada troca de cliente e
	// cancela a resposta anterior, para não sobrescrever com dados velhos.
	useEffect(() => {
		if (!formData.cliente_id) {
			setRecentes([]);
			return;
		}
		let cancelado = false;
		api
			.get(`/clients/${formData.cliente_id}/recent-items?limit=3`)
			.then((res) => {
				if (!cancelado) setRecentes(Array.isArray(res.data) ? res.data : []);
			})
			.catch(() => {
				if (!cancelado) setRecentes([]);
			});
		return () => {
			cancelado = true;
		};
	}, [formData.cliente_id]);

	// --- EFEITO: Calcular Taxa de cartão ao mudar forma/bandeira/parcelas (007) ---
	// Débito e crédito aplicam o percentual da bandeira × parcelas sobre a base
	// (subtotal após desconto). Ao sair do cartão, zera a taxa (só em ordem nova,
	// para não apagar um ajuste manual numa edição).
	useEffect(() => {
		if (formaCartao && percentualCartao > 0) {
			setFormData((prev) =>
				prev.taxa_extra === taxaCartao ? prev : { ...prev, taxa_extra: taxaCartao }
			);
		} else if (!formaCartao && formData.taxa_extra !== 0 && !editingOrder) {
			setFormData((prev) => ({ ...prev, taxa_extra: 0 }));
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [formaCartao, percentualCartao, taxaCartao]);

	// Espelha o rascunho para o pai. Fora das dependências de propósito: o pai
	// só lê no momento em que precisa decidir se pergunta antes de descartar.
	useEffect(() => {
		if (!rascunhoRef) return;
		rascunhoRef.current = { formData, gridItems, filesToUpload };
	});
	useEffect(() => {
		return () => {
			if (rascunhoRef) rascunhoRef.current = null;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
		if (!e.target.files) return;
		const escolhidos = Array.from(e.target.files);
		const aceitos: File[] = [];

		escolhidos.forEach((f) => {
			const ext = f.name.split(".").pop()?.toLowerCase() || "";
			if (f.size > MAX_FILE_MB * 1024 * 1024) {
				toast.error(
					`"${f.name}" tem ${(f.size / 1024 / 1024).toFixed(
						1
					)}MB — o limite é ${MAX_FILE_MB}MB.`
				);
			} else if (!EXT_PERMITIDAS.includes(ext)) {
				toast.error(`"${f.name}": extensão .${ext} não é aceita.`);
			} else {
				aceitos.push(f);
			}
		});

		if (aceitos.length === 0) {
			e.target.value = "";
			return;
		}
		setFilesToUpload((prev) => [...prev, ...aceitos]);
		setFormData((prev) => ({
			...prev,
			anexos: [...(prev.anexos || []), ...aceitos.map((f) => f.name)],
		}));
		e.target.value = "";
	};
	// Sem `<input type="file">` no formulário hoje, a função fica sem chamador.
	// É a fiação pronta para quando o campo de anexo voltar — não apagar.
	void handleFileUpload;

	// Acrescenta itens de um preset ou de uma sugestão do cliente à grade.
	// Acrescenta em vez de substituir, para permitir empilhar pré-definições.
	const handleAddItems = (novos: any[]) => {
		const convertidos = novos.map((raw) => toEditableItem(raw, priceTable));
		setGridItems((prev) => [...prev, ...convertidos]);
	};

	const handleSave = async (keepOpen = false) => {
		// Segunda guarda contra duplo envio (a primeira é o botão desabilitado).
		if (isSaving) return;

		if (!formData.cliente_id) {
			setFormErrors({ cliente: "Selecione um cliente" });
			toast.error("Selecione um cliente antes de salvar a ordem.");
			return;
		}
		setFormErrors({});

		// Linha em branco (usuário clicou "Adicionar linha" e não preencheu)
		// não vira item da ordem.
		const items = gridItems
			.filter((i) => i.servico)
			.map(({ _key, ...item }) => item);
		const subtotal =
			items.reduce((acc, i) => acc + (i.total || 0), 0) *
			(1 - (formData.desconto_pontual || 0) / 100);
		// Valor Final = Subtotal + Taxa Extra
		const total = subtotal + (formData.taxa_extra || 0);

		const client = clients.find((c) => c.id == formData.cliente_id);
		const dataPayload = new FormData();
		dataPayload.append("cliente_id", String(formData.cliente_id || 0));
		dataPayload.append("cliente_nome", client?.nome || "Desconhecido");
		dataPayload.append("descricao", formData.descricao || "");
		dataPayload.append("total", String(total));
		dataPayload.append("status", editingOrder ? editingOrder.status : "ABERTA");
		const novoStatusPagamento = formData.status_pagamento || "NAO_PAGO";
		dataPayload.append("status_pagamento", novoStatusPagamento);
		// Pedido 008: a data do pagamento é escolhida no formulário (padrão hoje,
		// editável e retroativa) e pode ser corrigida depois sem desfazer a baixa.
		// Enviamos sempre que PAGO (vale p/ ordem nova e edição); ao sair de PAGO,
		// limpamos. A receita passa a contar no período desta data (DATA_EFETIVA).
		if (novoStatusPagamento === "PAGO") {
			const dp = (formData.data_pagamento || "").slice(0, 10);
			dataPayload.append("data_pagamento", dp || Utils.localIsoNow());
		} else {
			dataPayload.append("data_pagamento", "");
		}
		dataPayload.append("forma_pagamento", formData.forma_pagamento || "");
		dataPayload.append("taxa_extra", String(formData.taxa_extra || 0));
		dataPayload.append("nota_fiscal", String(formData.nota_fiscal || false));

		// Pedidos 003/004: os recebimentos são a fonte da verdade do pagamento. O
		// backend deriva status/forma/data deles. PAGO simples = 1 recebimento com
		// o total; PAGO dividido ou PARCIAL = as linhas do editor; NÃO PAGO = vazio.
		const dpBase = (formData.data_pagamento || Utils.localIsoNow()).slice(0, 10);
		type RecPayload = {
			data: string; valor: number; forma: string;
			bandeira?: string | null; parcelas?: number | null; percentual?: number | null; taxa?: number;
		};
		// Pedido 007: anexa o snapshot do cartão à linha de cartão. `taxaLinha` é o
		// valor R$ do juros (só no caso de forma única; no dividido o total já traz
		// a taxa embutida e não a rateamos por linha neste round).
		const enriquecerCartao = (r: RecPayload, taxaLinha: number): RecPayload => {
			if (r.forma !== "DEBITO" && r.forma !== "CREDITO") return r;
			const pct = r.forma === "DEBITO"
				? Number(bandeiraSel?.debito) || 0
				: Number(bandeiraSel?.credito?.[String(cartaoParcelas)]) || 0;
			return {
				...r,
				bandeira: cartaoBandeira || bandeiraSel?.nome || null,
				parcelas: r.forma === "CREDITO" ? cartaoParcelas : 1,
				percentual: pct,
				taxa: taxaLinha,
			};
		};
		let recebimentosPayload: RecPayload[] = [];
		if (novoStatusPagamento === "PAGO" && !pagamentoDividido) {
			recebimentosPayload = [
				enriquecerCartao({ data: dpBase, valor: total, forma: formData.forma_pagamento || "" }, taxaCartao),
			];
		} else if (novoStatusPagamento === "PAGO" || novoStatusPagamento === "PARCIAL") {
			recebimentosPayload = (formData.recebimentos || [])
				.map((r) => ({
					data: (r.data || dpBase).slice(0, 10),
					valor: Number(r.valor) || 0,
					forma: r.forma || "",
				}))
				.filter((r) => r.valor > 0)
				.map((r) => enriquecerCartao(r, 0));
		}
		// Guarda: uma ordem PARCIAL antiga "a conferir" (sem recebimentos lançados)
		// não deve virar NÃO PAGO só por ser salva sem mexer no pagamento. Nesse
		// caso não enviamos `recebimentos` e o backend preserva o status atual.
		const enviarRecebimentos = !(novoStatusPagamento === "PARCIAL" && recebimentosPayload.length === 0);
		if (enviarRecebimentos) {
			dataPayload.append("recebimentos", JSON.stringify(recebimentosPayload));
		}

		// Envia datetime completo com hora local (BRT) para evitar +3h no servidor UTC
		const dateValue = editingOrder
			? (formData.data || Utils.localIsoNow())
			: (() => {
				const datePart = formData.data ? formData.data.split("T")[0] : Utils.localIsoNow().split("T")[0];
				return `${datePart}T${Utils.localIsoNow().split("T")[1]}`;
			})();
		dataPayload.append("data", dateValue);

		dataPayload.append("items", JSON.stringify(items));
		dataPayload.append(
			"anexos",
			JSON.stringify(Array.isArray(formData.anexos) ? formData.anexos : [])
		);
		filesToUpload.forEach((file) => dataPayload.append("files", file));

		setIsSaving(true);
		loading.show(editingOrder ? "Salvando ordem..." : "Criando ordem...");
		try {
			let savedOrder: Order;
			if (editingOrder && editingOrder.id) {
				const res = await api.put(`/orders/${editingOrder.id}`, dataPayload);
				const mergedData = { ...editingOrder, ...formData, ...res.data };
				savedOrder = sanitizeOrderResponse(mergedData);
			} else {
				const res = await api.post("/orders", dataPayload);
				const mergedData = {
					...formData,
					cliente_nome: client?.nome,
					total,
					...res.data,
				};
				savedOrder = sanitizeOrderResponse(mergedData);
			}
			if (keepOpen) {
				// Fica na página e já pronta para a próxima ordem do balcão.
				setFilesToUpload([]);
				setFormData({
					...DEFAULT_NEW_ORDER,
					data: Utils.localIsoNow(),
				});
				setGridItems([createEmptyItem()]);
				setFormErrors({});
				onSavedAndNew(savedOrder);
			} else {
				// Sai para a lista; o pai grava a ordem e avisa.
				onSaved(savedOrder, editingOrder ? "editado" : "criado");
			}
		} catch (err) {
			console.error(err);
			toast.error("Erro ao salvar a ordem. Nada foi gravado — tente novamente.");
		} finally {
			setIsSaving(false);
			loading.hide();
		}
	};

	// Sair com dados preenchidos pede confirmação — o preenchimento não pode
	// evaporar sem aviso.
	const aoCancelar = async () => {
		const temConteudo = temRascunho({ formData, gridItems, filesToUpload });
		if (temConteudo && !editingOrder) {
			const ok = await confirm({
				title: "Descartar esta ordem?",
				message: "O que você preencheu será perdido.",
				confirmLabel: "Descartar",
				cancelLabel: "Continuar editando",
				danger: true,
			});
			if (!ok) return;
		}
		onCancel();
	};

	// Atalhos válidos só enquanto nenhum diálogo auxiliar está por cima.
	useEffect(() => {
		if (atalhosBloqueados) return;
		const onKey = (e: KeyboardEvent) => {
			if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
				e.preventDefault();
				handleSave(false);
			} else if (e.altKey && e.key.toLowerCase() === "n") {
				e.preventDefault();
				setGridItems((prev) => [...prev, createEmptyItem()]);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
		// `editingOrder` e `clients` entram porque handleSave lê os dois: sem
		// eles o listener podia gravar com o modo (criação/edição) ou o nome do
		// cliente de um render anterior.
	}, [
		atalhosBloqueados,
		formData,
		gridItems,
		filesToUpload,
		isSaving,
		editingOrder,
		clients,
	]);

	const clientOptionsForForm = useMemo(
		() => clients.map((c) => ({ id: Number(c.id), label: c.nome })),
		[clients]
	);

	const clienteAtual = useMemo(
		() => clients.find((c) => c.id == formData.cliente_id),
		[clients, formData.cliente_id]
	);

	// A trilha é informativa. A única exigência real para salvar continua sendo
	// o cliente — "Descrição" cinza não pode sugerir que trava o salvamento.
	const etapas: Etapa[] = useMemo(() => {
		const itensValidos = gridItems.filter((i) => i.servico && (i.total || 0) > 0);
		return [
			{
				id: "cliente",
				label: "Cliente",
				completa: !!formData.cliente_id,
				resumo: clienteAtual?.nome,
			},
			{
				id: "pagamento",
				label: "Pagamento",
				completa: !!formData.status_pagamento && !!formData.forma_pagamento,
				resumo: [formData.status_pagamento, formData.forma_pagamento].filter(Boolean).join(" · "),
			},
			{
				id: "descricao",
				label: "Descrição",
				completa: !!formData.descricao?.trim(),
				opcional: true,
			},
			{
				id: "material",
				label: "Material",
				completa: itensValidos.length > 0,
				resumo: itensValidos.length > 0 ? `${itensValidos.length} item(ns)` : undefined,
			},
		];
	}, [
		formData.cliente_id,
		formData.status_pagamento,
		formData.forma_pagamento,
		formData.descricao,
		gridItems,
		clienteAtual,
	]);

	const refCliente = useRef<HTMLElement>(null);
	const refPagamento = useRef<HTMLElement>(null);
	const refDescricao = useRef<HTMLElement>(null);
	const refMaterial = useRef<HTMLElement>(null);

	const irParaSecao = (id: EtapaId) => {
		const alvo = {
			cliente: refCliente,
			pagamento: refPagamento,
			descricao: refDescricao,
			material: refMaterial,
		}[id];
		alvo.current?.scrollIntoView({ behavior: "smooth", block: "start" });
	};

	const secao = "bg-white border border-slate-200/70 rounded-xl shadow-card p-4";
	const rotulo = "block text-2xs font-bold text-ink-muted uppercase tracking-wide mb-1.5";

	return (
		// `lg:h-[calc(100dvh-6.5rem)]` trava a caixa inteira (cabeçalho + trilha +
		// formulário + rodapé) numa altura amarrada à viewport. Os 6.5rem (104px)
		// cobrem só o que fica ACIMA da caixa: Topbar (h-14 = 56px) + padding de
		// cima do <main> (md:p-8 = 32px) + o `top-4` (16px) do sticky abaixo.
		// O padding de BAIXO do <main> (outros 32px) não entra na conta — em vez
		// disso a caixa "sangra" por cima dele com `lg:-mb-8` (mesma ideia da
		// faixa de baixo, que já sangra os lados com `-mx-4 md:-mx-8`), então o
		// rodapé de Salvar/Desconto encosta mesmo na borda da tela, sem sobrar
		// vão embaixo. (Reservar os 32px do padding de baixo TAMBÉM na altura,
		// sem cancelar o padding, foi o erro da vez passada: sobrava um vão
		// vazio do tamanho desse padding entre o rodapé e o fim da tela.)
		// `dvh` em vez de `vh`: acompanha a barra de endereço sumindo no mobile;
		// e se o navegador não suportar a unidade, o calc() inteiro é descartado
		// e a caixa volta a crescer com o conteúdo — degrada para o comportamento
		// de antes, não quebra. Abaixo de `lg` nada disto atua: a página inteira
		// rola como sempre, e a trilha vira a faixa horizontal de chips (ver
		// ProgressRail).
		<div className='flex flex-col gap-3 lg:sticky lg:top-4 lg:h-[calc(100dvh_-_6.5rem)] lg:-mb-8'>
			<div className='flex items-center gap-2 flex-shrink-0'>
				<Button
					variant='ghost'
					size='sm'
					icon={<ArrowLeft className='w-4 h-4' />}
					onClick={aoCancelar}
				>
					Voltar
				</Button>
				<h2 className='text-base font-bold text-ink'>
					{editingOrder ? `Editar ordem #${editingOrder.id}` : "Nova ordem"}
				</h2>
				{editingOrder && (
					<ReciboButton
						orderId={Number(editingOrder.id)}
						variant='inline'
						className='ml-auto'
					/>
				)}
			</div>

			<div className='grid grid-cols-1 lg:grid-cols-[168px_1fr] gap-x-6 gap-y-3 lg:flex-1 lg:min-h-0'>
				{/* Sem rolagem própria: a grade estica esta coluna (align-content:
				    stretch, o padrão) até a altura da linha, e o conteúdo da trilha
				    é curto demais para preenchê-la — ela só fica parada ali. */}
				<div className='lg:pt-2.5'>
					<ProgressRail etapas={etapas} onIr={irParaSecao} />
				</div>

				{/* Única coluna que rola: `min-h-0` cancela o piso de altura que um
				    item de grid herda do próprio conteúdo — sem ele o overflow-y-auto
				    nunca entraria em ação, a coluna só cresceria além da linha. */}
				<div className='space-y-3 min-w-0 lg:overflow-y-auto lg:min-h-0 lg:pr-1'>
					{/* CLIENTE E DATA */}
					<section ref={refCliente} className={secao}>
						<div className='grid grid-cols-1 md:grid-cols-12 gap-3'>
							<div className='md:col-span-8 flex gap-2 items-end'>
								<div className='flex-1 min-w-0'>
									<label className={rotulo}>
										Cliente <span className='text-danger-500'>*</span>
									</label>
									<SearchableSelect
										options={clientOptionsForForm}
										value={formData.cliente_id || 0}
										onChange={(val) => {
											setFormData({ ...formData, cliente_id: val });
											setFormErrors({});
										}}
										placeholder='Busque nome ou telefone...'
										fullClients={clients}
										autoFocus={!editingOrder}
									/>
									{formErrors.cliente && (
										<p className='text-2xs text-danger-600 mt-1 font-medium'>
											{formErrors.cliente}
										</p>
									)}
								</div>
								<button
									type='button'
									onClick={onQuickClient}
									className='h-8 w-8 flex-shrink-0 inline-flex items-center justify-center bg-primary-50 text-primary-600 rounded-[10px] hover:bg-primary-100 transition-colors'
									title='Novo Cliente Rápido'
									aria-label='Cadastrar cliente rápido'
								>
									<Plus className='w-4 h-4' />
								</button>
							</div>
							<div className='md:col-span-4'>
								<label className={rotulo} htmlFor='ordem-data'>
									Data
								</label>
								<Input
									id='ordem-data'
									type='date'
									value={formData.data ? formData.data.split("T")[0] : ""}
									onChange={(e) =>
										setFormData({ ...formData, data: e.target.value })
									}
								/>
							</div>
						</div>
					</section>

					{/* PAGAMENTO — sem colapso: na página há espaço para tudo à vista. */}
					<section ref={refPagamento} className={secao}>
						{/* Nota Fiscal cabe na mesma linha dos outros campos: são quatro
						    escolhas curtas do mesmo assunto, e empilhá-la abaixo só
						    esticava a seção. */}
						<div className='grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3'>
							<div>
								<label className={rotulo} htmlFor='ordem-status-pag'>
									Status
								</label>
								<Select
									id='ordem-status-pag'
									value={formData.status_pagamento || "NAO_PAGO"}
									onChange={(e) => {
										const novo = e.target.value;
										setFormData((prev) => ({
											...prev,
											status_pagamento: novo as any,
											// Pedido 008: ao entrar em PAGO sem data, pré-preenche
											// com hoje (editável logo ao lado).
											data_pagamento:
												novo === "PAGO" && !prev.data_pagamento
													? Utils.localIsoNow()
													: prev.data_pagamento,
										}));
									}}
								>
									<option value='NAO_PAGO'>Não Pago</option>
									<option value='PARCIAL'>Parcial</option>
									<option value='PAGO'>Pago</option>
								</Select>
							</div>
							{/* Pedido 008: data real do pagamento (padrão hoje, editável e
							    retroativa). A receita entra no período desta data. */}
							{formData.status_pagamento === "PAGO" && (
								<div>
									<label className={rotulo} htmlFor='ordem-data-pag'>
										Data do pagamento
									</label>
									<Input
										id='ordem-data-pag'
										type='date'
										value={(formData.data_pagamento || "").slice(0, 10)}
										onChange={(e) =>
											setFormData({
												...formData,
												data_pagamento: e.target.value,
											})
										}
									/>
								</div>
							)}
							<div>
								<label className={rotulo} htmlFor='ordem-forma-pag'>
									Forma de pagamento
								</label>
								<Select
									id='ordem-forma-pag'
									value={formData.forma_pagamento || ""}
									onChange={(e) =>
										setFormData({
											...formData,
											forma_pagamento: e.target.value,
										})
									}
								>
									<option value=''>Selecione...</option>
									<option value='DINHEIRO'>Dinheiro</option>
									<option value='PIX'>PIX</option>
									<option value='DEBITO'>Cartão de Débito</option>
									<option value='CREDITO'>Cartão de Crédito</option>
								</Select>
							</div>
							{/* Pedido 007: bandeira + parcelas definem o percentual de cartão,
							    aplicado automaticamente na taxa (editável no campo abaixo). */}
							{formaCartao && (
								<div className='rounded-xl border border-slate-200 bg-slate-50/50 p-3 space-y-2'>
									<div className='grid grid-cols-2 gap-2'>
										<div>
											<label className={rotulo}>Bandeira</label>
											<Select
												value={cartaoBandeira}
												onChange={(e) => setCartaoBandeira(e.target.value)}
											>
												{bandeirasAtivas.length === 0 && <option value=''>—</option>}
												{bandeirasAtivas.map((b) => (
													<option key={b.nome} value={b.nome}>{b.nome}</option>
												))}
											</Select>
										</div>
										{formData.forma_pagamento === "CREDITO" && (
											<div>
												<label className={rotulo}>Parcelas</label>
												<Select
													value={String(cartaoParcelas)}
													onChange={(e) => setCartaoParcelas(Number(e.target.value))}
												>
													{Object.keys(bandeiraSel?.credito || { "1": 0 })
														.map(Number)
														.filter((n) => !Number.isNaN(n))
														.sort((a, b) => a - b)
														.map((p) => (
															<option key={p} value={p}>{p}x</option>
														))}
												</Select>
											</div>
										)}
									</div>
									<p className='text-2xs text-slate-500'>
										Taxa {percentualCartao.toFixed(2).replace(".", ",")}% sobre o valor após
										desconto → <strong>{Utils.formatCurrency(taxaCartao)}</strong>
									</p>
								</div>
							)}
							<div>
								<label className={rotulo} htmlFor='ordem-taxa'>
									Taxa / juros (R$)
								</label>
								<Input
									id='ordem-taxa'
									type='number'
									className='num'
									value={formData.taxa_extra || 0}
									onChange={(e) =>
										setFormData({
											...formData,
											taxa_extra: Number(e.target.value),
										})
									}
								/>
							</div>
							<div>
								<span className={rotulo}>Nota fiscal</span>
								{/* `radiogroup`: são dois estados excludentes do mesmo campo,
								    não dois botões de ação independentes. */}
								<div
									role='radiogroup'
									aria-label='Nota fiscal'
									className='flex h-8 p-0.5 bg-slate-100 rounded-[10px]'
								>
									{[
										{ nf: false, label: "Sem NF" },
										{ nf: true, label: "Com NF" },
									].map(({ nf, label }) => {
										const ativo = !!formData.nota_fiscal === nf;
										return (
											<button
												key={label}
												type='button'
												role='radio'
												aria-checked={ativo}
												onClick={() => setFormData({ ...formData, nota_fiscal: nf })}
												className={`flex-1 rounded-lg text-xs font-semibold transition-all duration-150 ${
													ativo
														? "bg-white text-primary-700 shadow-sm"
														: "text-ink-faint hover:text-ink-muted"
												}`}
											>
												{label}
											</button>
										);
									})}
								</div>
							</div>
						</div>
					</section>

					{/* RECEBIMENTOS (Pedidos 003/004): parcial + múltiplas formas */}
						{formData.status_pagamento !== "NAO_PAGO" && (() => {
							const status = formData.status_pagamento;
							const recs = formData.recebimentos || [];
							const recebido = recs.reduce((s, r) => s + (Number(r.valor) || 0), 0);
							const restante = Math.max(0, (totalOrdem || 0) - recebido);
							const mostrarEditor = status === "PARCIAL" || (status === "PAGO" && pagamentoDividido);
							const setRecs = (novos: any[]) => setFormData((prev) => ({ ...prev, recebimentos: novos }));
							const updRec = (i: number, campo: string, val: any) =>
								setRecs(recs.map((r, idx) => (idx === i ? { ...r, [campo]: val } : r)));
							return (
								<section className={secao}>
									<div className='flex items-center justify-between'>
										<span className={rotulo}>Recebimentos</span>
										{status === "PAGO" && (
											<button
												type='button'
												onClick={() => {
													const novo = !pagamentoDividido;
													setPagamentoDividido(novo);
													if (novo && recs.length === 0) {
														setRecs([{ data: (formData.data_pagamento || Utils.localIsoNow()).slice(0, 10), valor: totalOrdem || 0, forma: formData.forma_pagamento || "PIX" }]);
													}
												}}
												className='text-2xs font-bold text-primary-600 hover:text-primary-700'
											>
												{pagamentoDividido ? "— usar uma forma só" : "+ dividir em mais de uma forma"}
											</button>
										)}
									</div>
									{mostrarEditor && (
										<div className='mt-2 rounded-xl border border-slate-200 bg-slate-50/50 p-3 space-y-2'>
											{recs.map((r, i) => (
												<div key={i} className='flex items-center gap-2'>
													<Input type='date' className='w-36' value={(r.data || "").slice(0, 10)} onChange={(e) => updRec(i, "data", e.target.value)} />
													<Input type='number' className='num w-28' placeholder='Valor' value={r.valor ?? ""} onChange={(e) => updRec(i, "valor", Number(e.target.value))} />
													<Select value={r.forma || ""} onChange={(e) => updRec(i, "forma", e.target.value)}>
														<option value=''>Forma...</option>
														<option value='DINHEIRO'>Dinheiro</option>
														<option value='PIX'>PIX</option>
														<option value='DEBITO'>Cartão de Débito</option>
														<option value='CREDITO'>Cartão de Crédito</option>
													</Select>
													<button type='button' onClick={() => setRecs(recs.filter((_, idx) => idx !== i))} className='p-1.5 text-slate-400 hover:text-red-600 rounded-lg'>
														<X className='w-4 h-4' />
													</button>
												</div>
											))}
											<button
												type='button'
												onClick={() => setRecs([...recs, { data: Utils.localIsoNow().slice(0, 10), valor: restante > 0 ? restante : 0, forma: formData.forma_pagamento || "PIX" }])}
												className='text-2xs font-bold text-primary-600 hover:text-primary-700'
											>
												+ Adicionar recebimento
											</button>
											<div className='flex justify-end gap-4 text-xs pt-1.5 border-t border-slate-200'>
												<span className='text-slate-500'>Recebido: <strong className='text-slate-700'>{Utils.formatCurrency(recebido)}</strong></span>
												<span className={restante > 0.005 ? "text-amber-600" : "text-emerald-600"}>Restante: <strong>{Utils.formatCurrency(restante)}</strong></span>
											</div>
										</div>
									)}
								</section>
							);
						})()}

						{/* DESCRIÇÃO */}
					<section ref={refDescricao} className={secao}>
						<label className={rotulo} htmlFor='ordem-descricao'>
							Descrição
							<span className='ml-1.5 font-normal normal-case tracking-normal text-ink-faint'>
								opcional
							</span>
						</label>
						<Textarea
							id='ordem-descricao'
							rows={2}
							placeholder='Observações, detalhes de acabamento, prazo combinado...'
							value={formData.descricao}
							onChange={(e) =>
								setFormData({ ...formData, descricao: e.target.value })
							}
						/>
					</section>

					{/* MATERIAL: sugestões + grade editável de itens */}
					<section ref={refMaterial} className={`${secao} space-y-3`}>
						<SuggestionCards
							presets={presets}
							recentes={recentes}
							clienteNome={clienteAtual?.nome}
							onAddItems={handleAddItems}
							onManage={onManagePresets}
						/>
						<ItemGrid
							items={gridItems}
							priceTable={priceTable}
							machines={machines}
							onChange={setGridItems}
						/>
					</section>
				</div>
			</div>

			{/* RODAPÉ GRUDADO: desconto, total e ações. `flex-shrink-0`: dentro da
			    caixa travada (lg+) é só mais uma linha do flex column, sempre
			    visível por definição — não precisa de `sticky` para isso. O
			    `sticky bottom-0` continua a fazer o trabalho pesado abaixo de
			    `lg`, onde a caixa não tem altura amarrada e a página inteira rola.
			    As margens negativas cancelam o padding do <main> para a barra
			    sangrar de ponta a ponta da área de conteúdo. */}
			<div className='flex-shrink-0 sticky bottom-0 z-20 -mx-4 md:-mx-8 px-4 md:px-8 py-2.5 bg-white/95 backdrop-blur border-t border-slate-200'>
				<div className='flex flex-col sm:flex-row sm:items-center justify-between gap-3'>
					<div className='flex items-center gap-3'>
						{/* `htmlFor`: sem ele o leitor de tela anunciava só "campo
						    numérico" — o rótulo não envolve nem aponta para o input. */}
						<label
							htmlFor='ordem-desconto'
							className='text-2xs font-bold text-ink-muted uppercase'
						>
							Desconto (%)
						</label>
						<Input
							id='ordem-desconto'
							type='number'
							// `!w-20`: o Input do kit já traz `w-full`, e no CSS gerado
							// `.w-full` vem depois de `.w-20` — sem o `!` o campo de
							// desconto esticava e esmagava o Total Final no rodapé.
							className='!w-20 text-center font-bold'
							value={formData.desconto_pontual || 0}
							onChange={(e) =>
								setFormData({
									...formData,
									desconto_pontual: Number(e.target.value),
								})
							}
						/>
						<div className='pl-3 border-l border-slate-200'>
							<p className='text-2xs text-ink-faint font-bold uppercase'>
								Total Final
							</p>
							<p className='num text-lg font-bold text-primary-600 tracking-tight'>
								{Utils.formatCurrency(
									gridSubtotal *
										(1 - (formData.desconto_pontual || 0) / 100) +
										(formData.taxa_extra || 0)
								)}
							</p>
						</div>
					</div>
					<div className='flex items-center gap-2 justify-end'>
						<Button variant='ghost' onClick={aoCancelar}>
							Cancelar
						</Button>
						{!editingOrder && (
							<Button
								variant='secondary'
								onClick={() => handleSave(true)}
								loading={isSaving}
							>
								Salvar e nova
							</Button>
						)}
						<Button onClick={() => handleSave(false)} loading={isSaving}>
							Salvar Ordem
						</Button>
					</div>
				</div>
			</div>
		</div>
	);
};

import React, { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { Modal } from "@/components/ui/Modal";
import { Utils } from "@/utils";
import { Order, Client, PriceRule, Orcamento, CartaoTaxas } from "@/types";
import { OrderFilterPayload } from "@/components/shortcuts/shortcutTypes";
import { api } from "@/services/api";
import { useLoading } from "@/components/ui/LoadingOverlay";
import { useToast } from "@/components/ui/Toast";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { OrderPreset } from "./orders/presetTypes";
import { PresetManagerModal } from "./orders/PresetManagerModal";
import { OrdersList } from "./orders/OrdersList";
import { OrcamentoFormPage } from "./orders/OrcamentoFormPage";
import {
	OrderFormPage,
	RascunhoState,
	temRascunho,
	sanitizeOrderResponse,
} from "./orders/OrderFormPage";

interface Machine {
	id: number;
	nome: string;
	tipo: string;
}

// Pedido 007: fallback antes do carregamento da config do backend, e base para
// "adicionar bandeira". O backend semeia a config real (chave `cartao_taxas`).
const CARTAO_TAXAS_PADRAO: CartaoTaxas = {
	bandeiras: [{ nome: "Padrão", ativo: true, debito: 0, credito: { "1": 0, "2": 0, "3": 0 } }],
};
const PARCELAS_CONFIG = [1, 2, 3, 4, 5, 6];

export const OrderModule = ({
	clients,
	priceTable,
	orders,
	setOrders,
	onStockUpdate,
	machinery = [],
	setClients,
	newOrderSignal = 0,
	pendingOrderFilter = null,
	onPendingFilterApplied,
	orcamentos = [],
	setOrcamentos,
}: {
	clients: Client[];
	priceTable: PriceRule[];
	orders: Order[];
	setOrders: Function;
	onStockUpdate: Function;
	machinery?: Machine[];
	setClients: Function;
	newOrderSignal?: number;
	/** Filtro congelado num atalho, entregue pelo App com um nonce novo a cada clique. */
	pendingOrderFilter?: (OrderFilterPayload & { nonce: number }) | null;
	onPendingFilterApplied?: () => void;
	orcamentos?: Orcamento[];
	setOrcamentos?: Function;
}) => {
	// Vista atual do módulo. O formulário é página, não modal — foi assim que a
	// digitação parou de re-renderizar a lista inteira.
	const [view, setView] = useState<"list" | "form" | "orcamento-form" | "orcamento-detalhe">("list");
	const [editingOrder, setEditingOrder] = useState<Order | null>(null);
	// Nonce de montagem: cada abertura recria o `OrderFormPage` do zero, para o
	// estado interno nascer limpo mesmo quando já estávamos na página.
	const [formNonce, setFormNonce] = useState(0);

	const [editingOrcamento, setEditingOrcamento] = useState<Orcamento | null>(null);
	const [orcamentoNonce, setOrcamentoNonce] = useState(0);

	const [isConfigModalOpen, setIsConfigModalOpen] = useState(false);
	const [isQuickClientOpen, setIsQuickClientOpen] = useState(false);
	const [isPresetManagerOpen, setIsPresetManagerOpen] = useState(false);
	const [expandedOrderId, setExpandedOrderId] = useState<number | null>(null);
	// Pedidos 003/004/008: modal "Receber" (lança um recebimento pela lista).
	const [baixaOrder, setBaixaOrder] = useState<Order | null>(null);
	const [baixaData, setBaixaData] = useState("");
	const [baixaValor, setBaixaValor] = useState(0);
	const [baixaForma, setBaixaForma] = useState("PIX");
	// Pedido 002: seleção e modal de receber em lote.
	const [selecionados, setSelecionados] = useState<Set<number>>(new Set());
	const [loteModalOpen, setLoteModalOpen] = useState(false);
	const [loteForma, setLoteForma] = useState("PIX");
	const [loteData, setLoteData] = useState("");
	const [loteBandeira, setLoteBandeira] = useState("");
	const [loteParcelas, setLoteParcelas] = useState(1);
	const [expandedOrcamentoId, setExpandedOrcamentoId] = useState<number | null>(null);
	const [machinesList, setMachinesList] = useState<Machine[]>(machinery);
	const [isRefreshing, setIsRefreshing] = useState(false);
	const [presets, setPresets] = useState<OrderPreset[]>([]);

	// OneDrive web config para montar link direto
	const [onedriveConfig, setOnedriveConfig] = useState<{ cid: string; folderPath: string } | null>(null);
	useEffect(() => {
		api.get("/onedrive-web-config").then((res) => setOnedriveConfig(res.data)).catch(() => {});
	}, []);
	const loading = useLoading();
	const toast = useToast();
	const confirm = useConfirm();

	// Pedido 007: config de taxas de cartão por bandeira × parcelas.
	const [cartaoTaxas, setCartaoTaxas] = useState<CartaoTaxas>(CARTAO_TAXAS_PADRAO);

	// Novo Cliente Rápido
	const [quickClientData, setQuickClientData] = useState({
		nome: "",
		telefone: "",
		email: "",
	});
	// Cliente recém-criado no modal rápido. O nonce faz o formulário reagir
	// mesmo quando o mesmo cliente é criado duas vezes seguidas.
	const [clienteRapidoCriado, setClienteRapidoCriado] = useState<{
		id: number;
		nonce: number;
	} | null>(null);

	// Filtros de Data — mês atual por padrão.
	const [filterStart, setFilterStart] = useState(() => {
		const d = new Date();
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
	});
	const [filterEnd, setFilterEnd] = useState(() => {
		const d = new Date();
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(
			2,
			"0"
		)}-${String(d.getDate()).padStart(2, "0")}`;
	});

	const [filterClient, setFilterClient] = useState(0);
	const [filterServices, setFilterServices] = useState<string[]>([]);
	const [filterPaymentStatus, setFilterPaymentStatus] = useState<
		"TODOS" | "PAGO" | "NAO_PAGO" | "PARCIAL" | "ORCADO"
	>("TODOS");
	const [filterOrderStatus, setFilterOrderStatus] = useState<
		"TODOS" | "ABERTA" | "CONCLUIDA" | "CANCELADA" | "EM_ORCAMENTO" | "CONVERTIDO"
	>("TODOS");
	const [filterNF, setFilterNF] = useState<"TODOS" | "COM_NF" | "SEM_NF">("TODOS");

	// Paginação
	const [currentPage, setCurrentPage] = useState(1);
	const [pageSize, setPageSize] = useState(25);

	useEffect(() => {
		api
			.get("/machinery")
			.then((res) => {
				if (Array.isArray(res.data)) setMachinesList(res.data);
			})
			.catch(console.error);

		api
			.get("/config/cartao_taxas")
			.then((res) => {
				if (res.data.value) {
					try {
						const parsed = JSON.parse(res.data.value);
						if (parsed?.bandeiras?.length) setCartaoTaxas(parsed);
					} catch {
						/* mantém o padrão se o JSON estiver inválido */
					}
				}
			})
			.catch(console.error);

		api
			.get("/order-presets")
			.then((res) => {
				if (Array.isArray(res.data)) setPresets(res.data);
			})
			.catch(console.error);
	}, []);

	// --- FUNÇÃO DE REFRESH MANUAL (PONTO 3) ---
	const handleRefreshOrders = useCallback(async () => {
		setIsRefreshing(true);
		loading.show("Atualizando ordens...");
		try {
			const res = await api.get("/orders");
			const processed = res.data.map((o: any) => ({
				...o,
				items: typeof o.items === "string" ? JSON.parse(o.items) : o.items,
				anexos: typeof o.anexos === "string" ? JSON.parse(o.anexos) : o.anexos,
			}));
			setOrders(processed);
		} catch (err) {
			console.error("Erro ao atualizar ordens:", err);
			toast.error("Não foi possível atualizar a lista.");
		} finally {
			setIsRefreshing(false);
			loading.hide();
		}
	}, [loading, setOrders, toast]);

	// Limpa todos os filtros: volta ao período padrão (mês corrente) e zera os
	// demais. O botão "borrachinha" ao lado do refresh chama isto.
	const limparFiltros = useCallback(() => {
		const d = new Date();
		const mm = String(d.getMonth() + 1).padStart(2, "0");
		setFilterStart(`${d.getFullYear()}-${mm}-01`);
		setFilterEnd(`${d.getFullYear()}-${mm}-${String(d.getDate()).padStart(2, "0")}`);
		setFilterClient(0);
		setFilterServices([]);
		setFilterPaymentStatus("TODOS");
		setFilterOrderStatus("TODOS");
		setFilterNF("TODOS");
		setCurrentPage(1);
	}, []);

	const filteredOrders = useMemo(() => {
		return orders.filter((o) => {
			// Data efetiva: se PAGO, a data do pagamento; senão, a de criação.
			// Extrai YYYY-MM-DD direto da string (hora local, sem converter para UTC).
			const effective = Utils.effectiveOrderDate(o);
			const orderDateString = effective ? effective.split("T")[0] : "";
			if (filterStart && orderDateString < filterStart) return false;
			if (filterEnd && orderDateString > filterEnd) return false;
			if (filterClient !== 0 && o.cliente_id !== filterClient) return false;
			if (filterServices.length > 0) {
				const hasService = o.items.some((i) =>
					filterServices.includes(i.servico)
				);
				if (!hasService) return false;
			}
			if (filterPaymentStatus !== "TODOS") {
				const pag = o.status_pagamento || "NAO_PAGO";
				if (pag !== filterPaymentStatus) return false;
			}
			if (filterOrderStatus !== "TODOS" && filterOrderStatus !== "EM_ORCAMENTO" && filterOrderStatus !== "CONVERTIDO") {
				if (o.status !== filterOrderStatus) return false;
			}
			if (filterNF !== "TODOS") {
				if (filterNF === "COM_NF" && !o.nota_fiscal) return false;
				if (filterNF === "SEM_NF" && o.nota_fiscal) return false;
			}
			return true;
		});
	}, [
		orders,
		filterStart,
		filterEnd,
		filterClient,
		filterServices,
		filterPaymentStatus,
		filterOrderStatus,
		filterNF,
	]);

	// Reset page when filters change
	useEffect(() => { setCurrentPage(1); }, [filterStart, filterEnd, filterClient, filterServices, filterPaymentStatus, filterOrderStatus, filterNF]);

	// Paginated orders
	const totalPages = Math.max(1, Math.ceil(filteredOrders.length / pageSize));
	const paginatedOrders = useMemo(() => {
		const start = (currentPage - 1) * pageSize;
		return filteredOrders.slice(start, start + pageSize);
	}, [filteredOrders, currentPage, pageSize]);

	// --- CÁLCULO DE KPIS ---
	const summary = useMemo(() => {
		const totalDurationMs = filteredOrders.reduce((acc, o) => {
			if (o.status === "CONCLUIDA" && o.data_conclusao) {
				const diff =
					new Date(o.data_conclusao).getTime() - new Date(o.data).getTime();
				return diff > 0 ? acc + diff : acc;
			}
			return acc;
		}, 0);
		const countDuration = filteredOrders.filter(
			(o) => o.status === "CONCLUIDA" && o.data_conclusao
		).length;
		const avgTimeHours =
			countDuration > 0
				? totalDurationMs / countDuration / (1000 * 60 * 60)
				: 0;
		const avgTimeDisplay =
			avgTimeHours > 24
				? `${(avgTimeHours / 24).toFixed(1)} dias`
				: `${avgTimeHours.toFixed(1)} horas`;

		const totalOrders = filteredOrders.length;
		const openOrdersSnapshot = filteredOrders.filter(
			(o) => o.status === "ABERTA"
		).length;
		const completedOrdersSnapshot = filteredOrders.filter(
			(o) => o.status === "CONCLUIDA"
		).length;
		// Receita: soma o total das ordens não canceladas. "Recebida" considera
		// só PAGO/PARCIAL; "pendente" é o que falta receber (NAO_PAGO); e a
		// receita das ordens CANCELADA fica isolada, fora dos dois totais acima.
		let totalRevenue = 0;
		let pendingRevenue = 0;
		let cancelledRevenue = 0;
		for (const o of filteredOrders) {
			const valor = Number(o.total) || 0;
			if (o.status === "CANCELADA") {
				cancelledRevenue += valor;
				continue;
			}
			const pag = o.status_pagamento || "NAO_PAGO";
			if (pag === "PAGO" || pag === "PARCIAL") totalRevenue += valor;
			else pendingRevenue += valor;
		}

		return {
			totalOrders,
			openOrdersSnapshot,
			completedOrdersSnapshot,
			totalRevenue,
			pendingRevenue,
			cancelledRevenue,
			avgTimeDisplay,
		};
	}, [filteredOrders]);

	const uniqueServices = useMemo(
		() => [...new Set(priceTable.map((p) => p.Servico))].sort(),
		[priceTable]
	);

	const reloadPresets = useCallback(() => {
		api
			.get("/order-presets")
			.then((res) => setPresets(Array.isArray(res.data) ? res.data : []))
			.catch(console.error);
	}, []);

	// Os quatro handlers abaixo descem até `OrderRow`, que é memoizado: sem
	// identidade estável, memoizar a linha não serviria de nada.
	const handleDelete = useCallback(async (id: number) => {
		const ok = await confirm({
			title: `Apagar a ordem #${id}?`,
			message: "Esta ação não pode ser desfeita.",
			confirmLabel: "Apagar",
			danger: true,
		});
		if (!ok) return;
		try {
			await api.delete(`/orders/${id}`);
			setOrders((prev: Order[]) => prev.filter((o) => o.id !== id));
			toast.success(`Ordem #${id} apagada.`);
		} catch (err) {
			toast.error("Erro ao apagar a ordem.");
		}
	}, [confirm, setOrders, toast]);

	// Alterna a linha expandida. A regra é a mesma de antes — clicar na linha
	// já aberta fecha —, só que resolvida pelo estado anterior.
	const handleToggleExpand = useCallback((id: number) => {
		setExpandedOrderId((prev) => (prev === id ? null : id));
	}, []);

	const handleToggleExpandOrcamento = useCallback((id: number) => {
		setExpandedOrcamentoId((prev) => (prev === id ? null : id));
	}, []);

	const handleDeleteOrcamento = useCallback(async (id: number) => {
		const ok = await confirm({
			title: "Excluir orçamento?",
			message: "O orçamento e todas as suas versões serão removidos. Esta ação não pode ser desfeita.",
			confirmLabel: "Excluir",
			danger: true,
		});
		if (!ok) return;
		try {
			await api.delete(`/orcamentos/${id}`);
			setOrcamentos?.((prev: Orcamento[]) => prev.filter((o) => o.id !== id));
			toast.success("Orçamento excluído.");
		} catch {
			toast.error("Erro ao excluir orçamento.");
		}
	}, [confirm, setOrcamentos, toast]);

	const aplicarStatus = useCallback(async (order: Order, updates: Partial<Order>, dataPagamentoOverride?: string) => {
		if (updates.status === "CONCLUIDA" && order.status !== "CONCLUIDA") {
			const ok = await confirm({
				title: `Concluir a ordem #${order.id}?`,
				message: "O estoque será baixado conforme os itens da ordem.",
				confirmLabel: "Concluir",
			});
			if (!ok) return;
		} else if (updates.status === "CANCELADA") {
			const ok = await confirm({
				title: `Cancelar a ordem #${order.id}?`,
				confirmLabel: "Cancelar ordem",
				cancelLabel: "Voltar",
				danger: true,
			});
			if (!ok) return;
		}
		const statusLabel = updates.status === "CONCLUIDA" ? "Concluindo" : updates.status === "CANCELADA" ? "Cancelando" : "Atualizando";
		loading.show(`${statusLabel} ordem #${order.id}...`);
		try {
			// Envia data_conclusao com hora local quando conclui
			const finalUpdates = { ...updates };
			if (updates.status === "CONCLUIDA" && order.status !== "CONCLUIDA") {
				finalUpdates.data_conclusao = Utils.localIsoNow();
			}
			// data_pagamento: só grava ao ENTRAR em PAGO. Pedido 008 — usa a data
			// informada na baixa (padrão hoje, podendo ser retroativa); sem override,
			// cai em hoje. Ao sair de PAGO, limpa.
			// O `undefined` aqui não é cosmético: `order` (com o data_pagamento
			// antigo) é espalhado no body do PUT abaixo ANTES de finalUpdates. Sem
			// isto, esse valor velho seria reenviado como valor explícito, e o
			// backend o aceita com prioridade sobre o próprio fallback de
			// "saiu de PAGO" — ou seja, removê-la reintroduziria o bug de datas
			// obsoletas que essa coluna existe para evitar.
			if (updates.status_pagamento === "PAGO" && order.status_pagamento !== "PAGO") {
				finalUpdates.data_pagamento = dataPagamentoOverride || Utils.localIsoNow();
			} else if (updates.status_pagamento && updates.status_pagamento !== "PAGO" && order.status_pagamento === "PAGO") {
				finalUpdates.data_pagamento = undefined;
			}
			const res = await api.put(`/orders/${order.id}`, {
				...order,
				...finalUpdates,
			});
			const mergedOrder = { ...order, ...finalUpdates, ...res.data };
			const updatedOrder = sanitizeOrderResponse(mergedOrder);
			setOrders((prev: Order[]) =>
				prev.map((o) => (o.id === order.id ? updatedOrder : o))
			);
			if (updates.status === "CONCLUIDA") onStockUpdate(order.items);
		} catch (err) {
			toast.error("Erro ao atualizar o status da ordem.");
		} finally {
			loading.hide();
		}
	}, [confirm, loading, toast, setOrders, onStockUpdate]);

	// Mudanças de status da ORDEM (concluir/cancelar/reabrir) aplicam direto.
	// O pagamento agora é via recebimentos (Pedidos 003/004) — ver `receber`.
	const updateStatus = useCallback(async (order: Order, updates: Partial<Order>) => {
		await aplicarStatus(order, updates);
	}, [aplicarStatus]);

	// Pedidos 003/004/008: "Receber" lança um recebimento (valor + forma + data,
	// padrão = restante e hoje). O backend deriva o status pela soma e a receita
	// entra no período da data informada. Não mexe no status da ordem.
	const receber = useCallback((order: Order) => {
		const restante =
			order.valor_restante != null
				? order.valor_restante
				: Math.max(0, (order.total || 0) - (order.valor_recebido || 0));
		setBaixaOrder(order);
		setBaixaData(Utils.localIsoNow().slice(0, 10));
		setBaixaValor(restante > 0 ? Number(restante.toFixed(2)) : order.total || 0);
		setBaixaForma(order.forma_pagamento && order.forma_pagamento !== "MISTO" ? order.forma_pagamento : "PIX");
	}, []);

	const confirmarRecebimento = useCallback(async () => {
		if (!baixaOrder) return;
		const alvo = baixaOrder;
		setBaixaOrder(null);
		if (!(baixaValor > 0)) {
			toast.error("Informe um valor válido.");
			return;
		}
		loading.show(`Registrando recebimento da ordem #${alvo.id}...`);
		try {
			const res = await api.post(`/orders/${alvo.id}/recebimentos`, {
				valor: baixaValor,
				forma: baixaForma,
				data: baixaData,
			});
			const atualizada = sanitizeOrderResponse({ ...alvo, ...res.data });
			setOrders((prev: Order[]) => prev.map((o) => (o.id === alvo.id ? atualizada : o)));
		} catch {
			toast.error("Erro ao registrar recebimento.");
		} finally {
			loading.hide();
		}
	}, [baixaOrder, baixaValor, baixaForma, baixaData, loading, toast, setOrders]);

	// Pedido 002: seleção em lote.
	const toggleSelecionado = useCallback((id: number) => {
		setSelecionados((prev) => {
			const n = new Set(prev);
			n.has(id) ? n.delete(id) : n.add(id);
			return n;
		});
	}, []);
	const definirSelecionados = useCallback((ids: number[]) => setSelecionados(new Set(ids)), []);
	const abrirReceberLote = useCallback(() => {
		setLoteData(Utils.localIsoNow().slice(0, 10));
		setLoteForma("PIX");
		setLoteBandeira(cartaoTaxas.bandeiras.filter((b) => b.ativo)[0]?.nome || "");
		setLoteParcelas(1);
		setLoteModalOpen(true);
	}, [cartaoTaxas]);

	const confirmarReceberLote = useCallback(async () => {
		const ids = Array.from(selecionados);
		if (ids.length === 0) return;
		const ehCartao = loteForma === "DEBITO" || loteForma === "CREDITO";
		const band =
			cartaoTaxas.bandeiras.find((b) => b.nome === loteBandeira) ||
			cartaoTaxas.bandeiras.filter((b) => b.ativo)[0];
		const percentual = !ehCartao
			? 0
			: loteForma === "DEBITO"
			? Number(band?.debito) || 0
			: Number(band?.credito?.[String(loteParcelas)]) || 0;
		setLoteModalOpen(false);
		loading.show(`Recebendo ${ids.length} ordem(ns)...`);
		try {
			const res = await api.post("/orders/receber-lote", {
				ids,
				forma: loteForma,
				data: loteData,
				bandeira: ehCartao ? band?.nome || null : null,
				parcelas: ehCartao ? (loteForma === "CREDITO" ? loteParcelas : 1) : null,
				percentual: ehCartao ? percentual : null,
			});
			const atualizadas: Order[] = res.data?.atualizadas || [];
			const porId = new Map(atualizadas.map((o) => [o.id, sanitizeOrderResponse(o)]));
			setOrders((prev: Order[]) => prev.map((o) => porId.get(o.id!) || o));
			setSelecionados(new Set());
			toast.success(`${atualizadas.length} ordem(ns) recebida(s) em lote.`);
		} catch {
			toast.error("Erro ao receber em lote.");
		} finally {
			loading.hide();
		}
	}, [selecionados, loteForma, loteData, loteBandeira, loteParcelas, cartaoTaxas, loading, toast, setOrders]);

	// Resumo da seleção para o modal de lote (qtd, soma do restante, clientes).
	const loteResumo = useMemo(() => {
		const sel = orders.filter((o) => selecionados.has(Number(o.id)));
		const soma = sel.reduce(
			(acc, o) =>
				acc +
				(o.valor_restante != null
					? o.valor_restante
					: Math.max(0, (o.total || 0) - (o.valor_recebido || 0))),
			0
		);
		const clientes = Array.from(new Set(sel.map((o) => o.cliente_nome)));
		return { count: sel.length, soma, clientes };
	}, [orders, selecionados]);

	// Pedido 006: no cadastro rápido, sugere clientes já existentes parecidos
	// (nome/telefone, tolerando acento/espaço/grafia/1 letra) para evitar
	// duplicado antes de criar outro.
	const clientesParecidos = useMemo(() => {
		const nome = (quickClientData.nome || "").trim();
		if (nome.length < 3) return [];
		return clients
			.filter(
				(c) =>
					Utils.matchesSearch(nome, c.nome) ||
					(!!quickClientData.telefone &&
						Utils.matchesSearch(quickClientData.telefone, c.telefone))
			)
			.slice(0, 4);
	}, [clients, quickClientData.nome, quickClientData.telefone]);

	const usarClienteExistente = (c: Client) => {
		setClienteRapidoCriado({ id: Number(c.id), nonce: Date.now() });
		setIsQuickClientOpen(false);
	};

	// Pedido 007: edição da matriz de bandeiras × parcelas no modal de Taxas.
	const atualizarBandeira = (i: number, patch: Partial<CartaoTaxas["bandeiras"][number]>) =>
		setCartaoTaxas((prev) => ({
			bandeiras: prev.bandeiras.map((b, idx) => (idx === i ? { ...b, ...patch } : b)),
		}));
	const atualizarCredito = (i: number, parcela: number, valor: number) =>
		setCartaoTaxas((prev) => ({
			bandeiras: prev.bandeiras.map((b, idx) =>
				idx === i ? { ...b, credito: { ...b.credito, [String(parcela)]: valor } } : b
			),
		}));
	const adicionarBandeira = () =>
		setCartaoTaxas((prev) => ({
			bandeiras: [...prev.bandeiras, { nome: "Nova bandeira", ativo: true, debito: 0, credito: { "1": 0, "2": 0, "3": 0 } }],
		}));
	const removerBandeira = (i: number) =>
		setCartaoTaxas((prev) => ({ bandeiras: prev.bandeiras.filter((_, idx) => idx !== i) }));

	// SALVAR CONFIG DE TAXA
	const handleSaveConfig = async () => {
		try {
			await api.post("/config", {
				key: "cartao_taxas",
				value: JSON.stringify(cartaoTaxas),
			});
			toast.success("Taxas de cartão salvas com sucesso.");
			setIsConfigModalOpen(false);
		} catch (err) {
			toast.error("Erro ao salvar a configuração.");
		}
	};

	// SALVAR NOVO CLIENTE RÁPIDO
	const handleQuickClientSave = async () => {
		if (!quickClientData.nome) return toast.error("Informe o nome do cliente.");
		try {
			const res = await api.post("/clients", {
				nome: quickClientData.nome,
				telefone: quickClientData.telefone,
				email: quickClientData.email,
				tipo: "PF",
			});
			setClients((prev: Client[]) => [...prev, res.data]);
			// O formulário vive na página; o id do cliente novo chega por prop.
			setClienteRapidoCriado({ id: res.data.id, nonce: Date.now() });
			setIsQuickClientOpen(false);
			setQuickClientData({ nome: "", telefone: "", email: "" });
		} catch (e) {
			toast.error("Erro ao criar o cliente.");
		}
	};

	// Abre a página de formulário. Sem `order`, é criação.
	const abrirFormulario = useCallback((order?: Order) => {
		setEditingOrder(order || null);
		// Zera o cliente rápido: sem isso, a próxima abertura montaria já com o
		// cliente criado na sessão anterior do formulário.
		setClienteRapidoCriado(null);
		setFormNonce((n) => n + 1);
		setView("form");
	}, []);

	// "Nova Ordem" na barra de filtros — abre o formulário sem ordem em edição.
	const handleNewOrder = useCallback(() => abrirFormulario(), [abrirFormulario]);

	// Handlers de orçamento
	const handleNovoOrcamento = useCallback(() => {
		setEditingOrcamento(null);
		setOrcamentoNonce((n) => n + 1);
		setView("orcamento-form");
	}, []);

	const handleOpenOrcamento = useCallback((orc: Orcamento) => {
		loading.show("Abrindo orçamento...");
		setEditingOrcamento(orc);
		setOrcamentoNonce((n) => n + 1);
		setView("orcamento-detalhe");
	}, [loading]);

	// Atualiza apenas o array em memória — a navegação fica por conta do componente
	// (ele permanece aberto após o save; só "Voltar" volta para a lista)
	const aoSalvarOrcamento = useCallback((salvo: Orcamento, modo: "criado" | "editado") => {
		setOrcamentos?.((prev: Orcamento[]) =>
			modo === "criado" ? [salvo, ...prev] : prev.map((o) => (o.id === salvo.id ? salvo : o))
		);
	}, [setOrcamentos]);

	const aoOrcamentoConvertido = useCallback((novaOrdem: Order, orcamentoId: number) => {
		const ordemProcessada = sanitizeOrderResponse(novaOrdem);
		setOrders((prev: Order[]) => [ordemProcessada, ...prev]);
		setOrcamentos?.((prev: Orcamento[]) =>
			prev.map((o) =>
				o.id === orcamentoId
					? { ...o, status: "CONVERTIDO" as const, ordem_id: novaOrdem.id }
					: o
			)
		);
		setEditingOrcamento(null);
		setView("list");
		toast.success(`Orçamento convertido. Ordem #${novaOrdem.id} criada.`);
	}, [setOrders, setOrcamentos, toast]);

	const handleOpenConfig = useCallback(() => setIsConfigModalOpen(true), []);
	const handleQuickClient = useCallback(() => setIsQuickClientOpen(true), []);
	const handleManagePresets = useCallback(() => setIsPresetManagerOpen(true), []);

	// Salvar volta para a lista; os filtros e a página atual continuam
	// no estado deste componente e por isso sobrevivem à ida e à volta.
	const aoSalvar = useCallback((salva: Order, modo: "criado" | "editado") => {
		setOrders((prev: Order[]) =>
			modo === "criado" ? [salva, ...prev] : prev.map((o) => (o.id === salva.id ? salva : o))
		);
		setEditingOrder(null);
		setView("list");
		toast.success(modo === "criado" ? `Ordem #${salva.id} criada.` : `Ordem #${salva.id} atualizada.`);
	}, [setOrders, toast]);

	// "Salvar e nova": grava e permanece na página, já pronta para a próxima.
	const aoSalvarENova = useCallback((salva: Order) => {
		setOrders((prev: Order[]) => [salva, ...prev]);
		toast.success(`Ordem #${salva.id} criada.`);
	}, [setOrders, toast]);

	const aoCancelarFormulario = useCallback(() => {
		setEditingOrder(null);
		setView("list");
	}, []);

	// Espelho do estado do formulário, escrito pela própria página. Existe para
	// o efeito do `newOrderSignal` saber se há trabalho a perder sem depender do
	// conteúdo digitado — se dependesse, re-rodaria a cada tecla e perguntaria
	// sozinho no meio do preenchimento.
	const rascunhoRef = useRef<RascunhoState | null>(null);
	const formStateRef = useRef({ view, editingOrder });
	useEffect(() => {
		formStateRef.current = { view, editingOrder };
	});

	// Abre o formulário quando a topbar/paleta/atalho pede "nova ordem".
	// Ignora o valor inicial 0 para não abrir sozinho no primeiro render.
	//
	// Com a página aberta e algo em jogo — rascunho novo ou edição de uma ordem
	// existente —, pergunta antes: remontar a página faz o reset completo e não
	// há como voltar atrás depois dele. Recusando, nada é tocado.
	useEffect(() => {
		if (newOrderSignal <= 0) return;
		// Um sinal mais novo (ou uma recusa) não pode abrir o formulário depois
		// que este efeito já foi substituído — o módulo nunca desmonta.
		let cancelado = false;
		const pedirNovaOrdem = async () => {
			const atual = formStateRef.current;
			const rascunho = rascunhoRef.current;
			const emJogo =
				atual.view === "form" &&
				(!!atual.editingOrder || (!!rascunho && temRascunho(rascunho)));
			if (emJogo) {
				const ok = await confirm({
					title: "Descartar e começar uma ordem nova?",
					message: atual.editingOrder
						? `As alterações da ordem #${atual.editingOrder.id} serão perdidas.`
						: "O que você preencheu será perdido.",
					confirmLabel: "Começar nova",
					cancelLabel: "Continuar editando",
					danger: true,
				});
				if (!ok) return;
			}
			if (cancelado) return;
			abrirFormulario();
		};
		pedirNovaOrdem();
		return () => {
			cancelado = true;
		};
		// Depende só do sinal, de propósito: `confirm` é estável e o resto do
		// estado é lido pelos refs.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [newOrderSignal]);

	// Aplica o filtro que veio de um atalho. Volta para a lista, porque o filtro
	// só faz sentido lá — e voltar desmonta o formulário, então passa pela mesma
	// régua de descarte dos outros caminhos: edição aberta ou rascunho com
	// conteúdo pergunta antes. Recusando, o filtro NÃO é aplicado e o formulário
	// fica intacto.
	//
	// Depende do nonce: o App zera `pendingOrderFilter` no callback, então o
	// mesmo atalho clicado duas vezes seguidas volta a passar por aqui.
	useEffect(() => {
		if (!pendingOrderFilter) return;
		// Congela o payload: o efeito é assíncrono e `pendingOrderFilter` pode
		// ser zerado pelo App antes de chegarmos aos setters.
		const filtro = pendingOrderFilter;
		let cancelado = false;

		const aplicarFiltro = async () => {
			const atual = formStateRef.current;
			const rascunho = rascunhoRef.current;
			const emJogo =
				atual.view === "form" &&
				(!!atual.editingOrder || (!!rascunho && temRascunho(rascunho)));
			if (emJogo) {
				const ok = await confirm({
					title: "Descartar e aplicar o filtro salvo?",
					message: atual.editingOrder
						? `As alterações da ordem #${atual.editingOrder.id} serão perdidas.`
						: "O que você preencheu será perdido.",
					confirmLabel: "Aplicar filtro",
					cancelLabel: "Continuar editando",
					danger: true,
				});
				if (!ok) {
					// Mesmo recusando, o pendente precisa ser consumido: senão o
					// atalho fica pendurado no App e dispara sozinho depois.
					onPendingFilterApplied?.();
					return;
				}
			}
			if (cancelado) return;
			setFilterStart(filtro.filterStart);
			setFilterEnd(filtro.filterEnd);
			setFilterClient(filtro.filterClient);
			setFilterServices(filtro.filterServices);
			setFilterPaymentStatus(filtro.filterPaymentStatus);
			setFilterOrderStatus(filtro.filterOrderStatus);
			setFilterNF(filtro.filterNF);
			setCurrentPage(1);
			setView("list");
			onPendingFilterApplied?.();
		};
		aplicarFiltro();
		return () => {
			cancelado = true;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [pendingOrderFilter?.nonce]);

	// Os três diálogos auxiliares abrem POR CIMA da página; enquanto um deles
	// estiver aberto, os atalhos do formulário ficam congelados.
	const atalhosBloqueados =
		isQuickClientOpen || isPresetManagerOpen || isConfigModalOpen || loteModalOpen;

	return (
		<div className='flex flex-col space-y-4 sm:space-y-6 pb-12'>
			{view === "form" ? (
				/* PÁGINA DE FORMULÁRIO — `key` força estado limpo a cada abertura. */
				<OrderFormPage
					key={`${editingOrder ? editingOrder.id : "novo"}-${formNonce}`}
					editingOrder={editingOrder}
					clients={clients}
					priceTable={priceTable}
					machines={machinesList}
					presets={presets}
					cartaoTaxas={cartaoTaxas}
					onCancel={aoCancelarFormulario}
					onSaved={aoSalvar}
					onSavedAndNew={aoSalvarENova}
					onQuickClient={handleQuickClient}
					onManagePresets={handleManagePresets}
					atalhosBloqueados={atalhosBloqueados}
					rascunhoRef={rascunhoRef}
					clienteRapidoCriado={clienteRapidoCriado}
				/>
			) : view === "orcamento-form" || view === "orcamento-detalhe" ? (
				<OrcamentoFormPage
					key={`orc-${editingOrcamento?.id ?? "novo"}-${orcamentoNonce}`}
					editingOrcamento={editingOrcamento}
					clients={clients}
					priceTable={priceTable}
					machines={machinesList}
					presets={presets}
					onCancel={() => { setEditingOrcamento(null); setView("list"); }}
					onSaved={aoSalvarOrcamento}
					onConverted={aoOrcamentoConvertido}
				/>
			) : (
				/* VISTA DE LISTA — os estados de filtro e paginação continuam aqui e
				   descem por prop, para sobreviverem à ida e à volta do formulário. */
				<OrdersList
					orders={orders}
					clients={clients}
					filteredOrders={filteredOrders}
					paginatedOrders={paginatedOrders}
					selecionados={selecionados}
					onToggleSelecionado={toggleSelecionado}
					onSetSelecionados={definirSelecionados}
					onReceberLote={abrirReceberLote}
					summary={summary}
					uniqueServices={uniqueServices}
					filterStart={filterStart}
					setFilterStart={setFilterStart}
					filterEnd={filterEnd}
					setFilterEnd={setFilterEnd}
					filterClient={filterClient}
					setFilterClient={setFilterClient}
					filterServices={filterServices}
					setFilterServices={setFilterServices}
					filterPaymentStatus={filterPaymentStatus}
					setFilterPaymentStatus={setFilterPaymentStatus}
					filterOrderStatus={filterOrderStatus}
					setFilterOrderStatus={setFilterOrderStatus}
					filterNF={filterNF}
					setFilterNF={setFilterNF}
					currentPage={currentPage}
					setCurrentPage={setCurrentPage}
					pageSize={pageSize}
					setPageSize={setPageSize}
					expandedOrderId={expandedOrderId}
					onToggleExpand={handleToggleExpand}
					expandedOrcamentoId={expandedOrcamentoId}
					onToggleExpandOrcamento={handleToggleExpandOrcamento}
					onNewOrder={handleNewOrder}
					onEditOrder={abrirFormulario}
					onDelete={handleDelete}
					onUpdateStatus={updateStatus}
					onReceber={receber}
					onRefresh={handleRefreshOrders}
					onClearFilters={limparFiltros}
					onOpenConfig={handleOpenConfig}
					onedriveConfig={onedriveConfig}
					isRefreshing={isRefreshing}
					orcamentos={orcamentos}
					onNewOrcamento={handleNovoOrcamento}
					onOpenOrcamento={handleOpenOrcamento}
					onDeleteOrcamento={handleDeleteOrcamento}
				/>
			)}

			{/* MODAL CONFIGURAÇÃO TAXAS DE CARTÃO (Pedido 007) */}
			<Modal
				isOpen={isConfigModalOpen}
				onClose={() => setIsConfigModalOpen(false)}
				title='Taxas de cartão por bandeira'
				size='lg'
			>
				<div className='space-y-4'>
					<p className='text-2xs text-slate-400'>
						Percentuais aplicados automaticamente sobre o valor (após desconto) quando a
						forma de pagamento for cartão. O débito usa 1 percentual; o crédito varia por
						parcela. Bandeiras inativas não aparecem na ordem.
					</p>
					<div className='space-y-3 max-h-[55vh] overflow-y-auto pr-1'>
						{cartaoTaxas.bandeiras.map((b, i) => (
							<div key={i} className='rounded-xl border border-slate-200 p-3 space-y-2.5 bg-slate-50/40'>
								<div className='flex items-center gap-2'>
									<input
										className='flex-1 border border-slate-200 p-2 rounded-[10px] font-semibold text-sm'
										value={b.nome}
										onChange={(e) => atualizarBandeira(i, { nome: e.target.value })}
										placeholder='Nome da bandeira'
									/>
									<button
										type='button'
										onClick={() => atualizarBandeira(i, { ativo: !b.ativo })}
										className={`px-2.5 h-9 rounded-[10px] text-xs font-bold transition ${
											b.ativo ? "bg-emerald-100 text-emerald-700" : "bg-slate-200 text-slate-500"
										}`}
									>
										{b.ativo ? "Ativa" : "Inativa"}
									</button>
									<button
										type='button'
										onClick={() => removerBandeira(i)}
										className='px-2.5 h-9 rounded-[10px] text-xs font-bold bg-red-50 text-red-600 hover:bg-red-100'
									>
										Remover
									</button>
								</div>
								<div className='flex flex-wrap items-end gap-3'>
									<label className='text-2xs font-bold text-slate-500 uppercase'>
										Débito (%)
										<input
											type='number'
											className='mt-1 block w-24 border border-slate-200 p-2 rounded-[10px] num'
											value={b.debito}
											onChange={(e) => atualizarBandeira(i, { debito: Number(e.target.value) })}
										/>
									</label>
									<div className='flex-1'>
										<span className='text-2xs font-bold text-slate-500 uppercase'>Crédito por parcela (%)</span>
										<div className='mt-1 flex flex-wrap gap-2'>
											{PARCELAS_CONFIG.map((p) => (
												<label key={p} className='text-center'>
													<span className='block text-2xs text-slate-400'>{p}x</span>
													<input
														type='number'
														className='block w-16 border border-slate-200 p-2 rounded-[10px] num text-sm'
														value={b.credito?.[String(p)] ?? ""}
														onChange={(e) => atualizarCredito(i, p, Number(e.target.value))}
													/>
												</label>
											))}
										</div>
									</div>
								</div>
							</div>
						))}
					</div>
					<div className='flex justify-between items-center pt-2'>
						<button
							onClick={adicionarBandeira}
							className='text-xs font-bold text-primary-600 hover:text-primary-700'
						>
							+ Adicionar bandeira
						</button>
						<button
							onClick={handleSaveConfig}
							className='bg-indigo-600 text-white px-4 py-2 rounded-[10px] font-bold text-sm'
						>
							Salvar Configuração
						</button>
					</div>
				</div>
			</Modal>

			{/* MODAL DATA DO PAGAMENTO (baixa rápida — Pedido 008) */}
			<Modal
				isOpen={!!baixaOrder}
				onClose={() => setBaixaOrder(null)}
				title={baixaOrder ? `Receber — ordem #${baixaOrder.id}` : "Receber"}
				size='sm'
			>
				<div className='space-y-4'>
					<div>
						<label className='block text-xs font-bold text-slate-500 uppercase mb-1.5'>
							Data do pagamento
						</label>
						<input
							type='date'
							className='w-full border border-slate-200 p-2.5 rounded-[10px]'
							value={baixaData}
							onChange={(e) => setBaixaData(e.target.value)}
						/>
						<p className='text-2xs text-slate-400 mt-1'>
							A receita entra no período desta data. Padrão: hoje. Pode ser
							retroativa (ex.: pagamento que caiu em outro mês).
						</p>
					</div>
					<div className='grid grid-cols-2 gap-3'>
						<div>
							<label className='block text-xs font-bold text-slate-500 uppercase mb-1.5'>
								Valor recebido (R$)
							</label>
							<input
								type='number'
								step='0.01'
								className='num w-full border border-slate-200 p-2.5 rounded-[10px]'
								value={baixaValor}
								onChange={(e) => setBaixaValor(Number(e.target.value))}
							/>
						</div>
						<div>
							<label className='block text-xs font-bold text-slate-500 uppercase mb-1.5'>
								Forma
							</label>
							<select
								className='w-full border border-slate-200 p-2.5 rounded-[10px] bg-white'
								value={baixaForma}
								onChange={(e) => setBaixaForma(e.target.value)}
							>
								<option value='DINHEIRO'>Dinheiro</option>
								<option value='PIX'>PIX</option>
								<option value='DEBITO'>Cartão de Débito</option>
								<option value='CREDITO'>Cartão de Crédito</option>
							</select>
						</div>
					</div>
					{baixaOrder && (baixaOrder.valor_recebido || 0) > 0 && (
						<p className='text-2xs text-slate-500'>
							Já recebido: <strong>{Utils.formatCurrency(baixaOrder.valor_recebido || 0)}</strong> · Total:{" "}
							<strong>{Utils.formatCurrency(baixaOrder.total || 0)}</strong>
						</p>
					)}
					<div className='flex justify-end gap-2 pt-2'>
						<button
							onClick={() => setBaixaOrder(null)}
							className='px-4 py-2 rounded-[10px] font-bold text-sm text-slate-600 hover:bg-slate-100'
						>
							Cancelar
						</button>
						<button
							onClick={confirmarRecebimento}
							className='bg-indigo-600 text-white px-4 py-2 rounded-[10px] font-bold text-sm'
						>
							Registrar recebimento
						</button>
					</div>
				</div>
			</Modal>

			{/* MODAL RECEBER EM LOTE (Pedido 002) */}
			<Modal
				isOpen={loteModalOpen}
				onClose={() => setLoteModalOpen(false)}
				title='Receber em lote'
				size='sm'
			>
				<div className='space-y-4'>
					<div className='rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600'>
						<p>
							<strong>{loteResumo.count}</strong> ordem(ns) ·{" "}
							{loteResumo.clientes.length === 1
								? loteResumo.clientes[0]
								: `${loteResumo.clientes.length} clientes`}
						</p>
						<p className='mt-1'>
							Total a receber:{" "}
							<strong className='text-emerald-600'>{Utils.formatCurrency(loteResumo.soma)}</strong>
						</p>
						<p className='mt-1 text-2xs text-slate-400'>
							Cada ordem recebe o seu restante. Só muda o pagamento — o status da ordem
							(Aberta/Concluída) continua igual.
						</p>
					</div>
					<div>
						<label className='block text-xs font-bold text-slate-500 uppercase mb-1.5'>
							Data do pagamento
						</label>
						<input
							type='date'
							className='w-full border border-slate-200 p-2.5 rounded-[10px]'
							value={loteData}
							onChange={(e) => setLoteData(e.target.value)}
						/>
					</div>
					<div>
						<label className='block text-xs font-bold text-slate-500 uppercase mb-1.5'>Forma</label>
						<select
							className='w-full border border-slate-200 p-2.5 rounded-[10px] bg-white'
							value={loteForma}
							onChange={(e) => setLoteForma(e.target.value)}
						>
							<option value='DINHEIRO'>Dinheiro</option>
							<option value='PIX'>PIX</option>
							<option value='DEBITO'>Cartão de Débito</option>
							<option value='CREDITO'>Cartão de Crédito</option>
						</select>
					</div>
					{(loteForma === "DEBITO" || loteForma === "CREDITO") && (
						<div className='grid grid-cols-2 gap-3'>
							<div>
								<label className='block text-xs font-bold text-slate-500 uppercase mb-1.5'>Bandeira</label>
								<select
									className='w-full border border-slate-200 p-2.5 rounded-[10px] bg-white'
									value={loteBandeira}
									onChange={(e) => setLoteBandeira(e.target.value)}
								>
									{cartaoTaxas.bandeiras
										.filter((b) => b.ativo)
										.map((b) => (
											<option key={b.nome} value={b.nome}>{b.nome}</option>
										))}
								</select>
							</div>
							{loteForma === "CREDITO" && (
								<div>
									<label className='block text-xs font-bold text-slate-500 uppercase mb-1.5'>Parcelas</label>
									<select
										className='w-full border border-slate-200 p-2.5 rounded-[10px] bg-white'
										value={String(loteParcelas)}
										onChange={(e) => setLoteParcelas(Number(e.target.value))}
									>
										{Object.keys(
											cartaoTaxas.bandeiras.find((b) => b.nome === loteBandeira)?.credito || { "1": 0 }
										)
											.map(Number)
											.filter((n) => !Number.isNaN(n))
											.sort((a, b) => a - b)
											.map((p) => (
												<option key={p} value={p}>{p}x</option>
											))}
									</select>
								</div>
							)}
						</div>
					)}
					<div className='flex justify-end gap-2 pt-2'>
						<button
							onClick={() => setLoteModalOpen(false)}
							className='px-4 py-2 rounded-[10px] font-bold text-sm text-slate-600 hover:bg-slate-100'
						>
							Cancelar
						</button>
						<button
							onClick={confirmarReceberLote}
							className='bg-emerald-600 text-white px-4 py-2 rounded-[10px] font-bold text-sm'
						>
							Confirmar {loteResumo.count} ordem(ns)
						</button>
					</div>
				</div>
			</Modal>

			{/* MODAL GERENCIAR PRÉ-DEFINIÇÕES */}
			<PresetManagerModal
				isOpen={isPresetManagerOpen}
				onClose={() => setIsPresetManagerOpen(false)}
				presets={presets}
				priceTable={priceTable}
				machines={machinesList}
				onChanged={reloadPresets}
			/>

			{/* MODAL CLIENTE RÁPIDO */}
			<Modal
				isOpen={isQuickClientOpen}
				onClose={() => setIsQuickClientOpen(false)}
				title='Novo Cliente Rápido'
				size='sm'
			>
				<div className='space-y-4'>
					<div>
						<label className='block text-xs font-bold text-slate-500 uppercase mb-1'>
							Nome *
						</label>
						<input
							type='text'
							className='w-full border border-slate-200 p-2 rounded-[8px]'
							value={quickClientData.nome}
							onChange={(e) =>
								setQuickClientData({ ...quickClientData, nome: e.target.value })
							}
						/>
					</div>
					<div>
						<label className='block text-xs font-bold text-slate-500 uppercase mb-1'>
							Telefone
						</label>
						<input
							type='text'
							className='w-full border border-slate-200 p-2 rounded-[8px]'
							value={quickClientData.telefone}
							onChange={(e) =>
								setQuickClientData({
									...quickClientData,
									telefone: e.target.value,
								})
							}
						/>
					</div>
					<div>
						<label className='block text-xs font-bold text-slate-500 uppercase mb-1'>
							E-mail
						</label>
						<input
							type='email'
							className='w-full border border-slate-200 p-2 rounded-[8px]'
							value={quickClientData.email}
							onChange={(e) =>
								setQuickClientData({
									...quickClientData,
									email: e.target.value,
								})
							}
						/>
					</div>
					{/* Pedido 006: evita duplicado — sugere cliente já cadastrado parecido. */}
					{clientesParecidos.length > 0 && (
						<div className='rounded-lg border border-amber-200 bg-amber-50 p-2.5'>
							<p className='text-2xs font-bold text-amber-800 mb-1.5'>
								Já existe cliente parecido — use o existente para não duplicar:
							</p>
							<div className='space-y-1'>
								{clientesParecidos.map((c) => (
									<button
										key={c.id}
										type='button'
										onClick={() => usarClienteExistente(c)}
										className='w-full flex items-center justify-between gap-2 text-left px-2 py-1 rounded-md bg-white border border-amber-200 hover:border-amber-300 hover:bg-amber-100/50 transition'
									>
										<span className='text-xs font-semibold text-slate-700 truncate'>
											{c.nome}
											{c.telefone && (
												<span className='text-slate-400 font-normal'> · {c.telefone}</span>
											)}
										</span>
										<span className='text-[10px] font-bold text-amber-700 flex-shrink-0'>
											Usar este
										</span>
									</button>
								))}
							</div>
						</div>
					)}
					<div className='flex justify-end pt-2'>
						<button
							onClick={handleQuickClientSave}
							className='bg-emerald-600 text-white px-4 py-2 rounded-[10px] font-bold text-sm'
						>
							Criar Cliente
						</button>
					</div>
				</div>
			</Modal>
		</div>
	);
};

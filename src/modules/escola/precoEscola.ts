/**
 * Cálculo de preço da escola no cliente (espelha escola/precos.ts do backend).
 * As opções de cada categoria são derivadas da própria tabela de preços
 * carregada — então editar a tabela reflete no formulário sem mudar código.
 */
import type { InstituicaoPreco } from "@/types";

export const CATEGORIA_LABELS: Record<string, string> = {
	COPIA_PB: "Cópia P&B",
	IMPRESSAO_PB: "Impressão P&B",
	COPIA_IMPR_COLOR: "Cópia/Impressão Color",
	COUCHE_PB: "Papel Couché P&B",
	COUCHE_COLOR: "Papel Couché Color",
	ADESIVO_COMUM: "Adesivo Comum",
	ADESIVO_FOTO: "Adesivo Fotográfico",
	ENCADERNACAO: "Encadernação",
	PLASTIFICACAO: "Plastificação",
	PAPEL_FOTO: "Papel Foto",
	GUILHOTINA: "Guilhotina",
	SILHOUETTE: "Silhouette",
	AJUSTE_MANUAL: "Ajuste Manual",
};

// Ordem de exibição das categorias no seletor.
export const CATEGORIA_ORDEM = [
	"COPIA_PB", "IMPRESSAO_PB", "COPIA_IMPR_COLOR",
	"COUCHE_PB", "COUCHE_COLOR", "ADESIVO_COMUM", "ADESIVO_FOTO",
	"ENCADERNACAO", "PLASTIFICACAO", "PAPEL_FOTO",
	"GUILHOTINA", "SILHOUETTE", "AJUSTE_MANUAL",
];

// Ordem das categorias na tela de CONFIG (3 colunas). Fixas primeiro, resto
// alfabético por rótulo. Distinta de CATEGORIA_ORDEM (seletor da ordem).
export const CATEGORIA_ORDEM_CONFIG = [
	"COPIA_IMPR_COLOR", "COPIA_PB", "IMPRESSAO_PB",
	"COUCHE_PB", "COUCHE_COLOR", "PLASTIFICACAO",
	"ADESIVO_COMUM", "ADESIVO_FOTO", "ENCADERNACAO", "PAPEL_FOTO",
	"GUILHOTINA", "SILHOUETTE", "AJUSTE_MANUAL",
];

const ativos = (precos: InstituicaoPreco[]) => precos.filter((p) => p.ativo !== false);
// "-" é o sentinela de "característica ausente" (serviços personalizados).
// Normaliza "", null e "-" todos para null → casam entre si no preço.
const norm = (v: unknown) =>
	(v === undefined || v === null || v === "" || v === "-" ? null : v);
const uniq = (arr: (string | undefined)[]) =>
	Array.from(new Set(arr.filter((v): v is string => !!v && v !== "-")));

// Serviços personalizados têm categoria com prefixo "SVC_".
export const isServicoCustom = (categoria: string) => categoria.startsWith("SVC_");

// Rótulo de uma categoria: built-in via CATEGORIA_LABELS; personalizado via o
// label gravado nas linhas; senão a própria chave.
export const labelDe = (precos: InstituicaoPreco[], categoria: string): string => {
	if (CATEGORIA_LABELS[categoria]) return CATEGORIA_LABELS[categoria];
	const row = precos.find((p) => p.categoria === categoria && p.label);
	return row?.label || categoria;
};

// Built-ins na ordem fixa + personalizados (SVC_*) presentes, ordenados por nome.
export const categoriasDisponiveis = (precos: InstituicaoPreco[]) => {
	const presentes = Array.from(new Set(precos.map((p) => p.categoria)));
	const builtins = CATEGORIA_ORDEM.filter((c) => presentes.includes(c));
	const customs = presentes
		.filter(isServicoCustom)
		.sort((a, b) => labelDe(precos, a).localeCompare(labelDe(precos, b)));
	return [...builtins, ...customs];
};

export const opcoesTamanho = (precos: InstituicaoPreco[], categoria: string) =>
	uniq(ativos(precos).filter((p) => p.categoria === categoria).map((p) => p.tamanho));

export const opcoesGramatura = (precos: InstituicaoPreco[], categoria: string) =>
	uniq(ativos(precos).filter((p) => p.categoria === categoria).map((p) => p.gramatura));

export const opcoesCor = (precos: InstituicaoPreco[], categoria: string) =>
	uniq(ativos(precos).filter((p) => p.categoria === categoria).map((p) => p.cor));

export interface ItemEscola {
	categoria: string;
	gramatura?: string;
	tamanho?: string;
	cor?: "PB" | "COLOR" | string;
	quantidade: number;
}

/** Casa a linha de preço para um item (encadernação casa pela faixa de folhas). */
export function casarPreco(precos: InstituicaoPreco[], item: ItemEscola): InstituicaoPreco | null {
	const lista = ativos(precos);
	if (item.categoria === "ENCADERNACAO") {
		return (
			lista.find((p) =>
				p.categoria === "ENCADERNACAO" &&
				norm(p.tamanho) === norm(item.tamanho) &&
				item.quantidade >= (p.faixa_min ?? 0) &&
				item.quantidade <= (p.faixa_max ?? Number.MAX_SAFE_INTEGER)
			) ?? null
		);
	}
	return (
		lista.find((p) =>
			p.categoria === item.categoria &&
			norm(p.gramatura) === norm(item.gramatura) &&
			norm(p.tamanho) === norm(item.tamanho) &&
			norm(p.cor) === norm(item.cor)
		) ?? null
	);
}

export function calcularPrecoInstituicao(
	precos: InstituicaoPreco[], item: ItemEscola
): { unitPrice: number; total: number; ruleApplied: string } {
	const regra = casarPreco(precos, item);
	const unitPrice = regra ? Number(regra.valor_unitario) : 0;
	return {
		unitPrice,
		total: unitPrice * (Number(item.quantidade) || 0),
		ruleApplied: regra
			? `${item.categoria}${item.gramatura ? " " + item.gramatura : ""}${item.tamanho ? " " + item.tamanho : ""}${item.cor ? " " + item.cor : ""}`.trim()
			: "SEM_PRECO",
	};
}

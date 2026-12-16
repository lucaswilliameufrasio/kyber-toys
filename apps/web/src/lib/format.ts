const brl = new Intl.NumberFormat("pt-BR", {
	style: "currency",
	currency: "BRL"
});

const integer = new Intl.NumberFormat("pt-BR");

export function formatBRL(cents: number): string {
	return brl.format(cents / 100);
}

export function formatPrice(cents: number): string {
	return (cents / 100).toLocaleString("pt-BR", {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2
	});
}

export function formatInteger(value: number): string {
	return integer.format(value);
}

export function formatMinute(minute: number): string {
	const hours = Math.floor(minute / 60) % 24;
	const minutes = Math.floor(minute % 60);
	return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export function formatPercent(value: number): string {
	const sign = value > 0 ? "+" : "";
	return `${sign}${value.toLocaleString("pt-BR", {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2
	})}%`;
}

export function traderLabel(trader: string): string {
	return trader.charAt(0).toUpperCase() + trader.slice(1);
}

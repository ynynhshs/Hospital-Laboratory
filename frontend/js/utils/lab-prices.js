// ==========================================
// MEDILINK LABORATORY
// SHARED LABORATORY PRICE UTILITY
// ==========================================
// Laboratory prices live in a separate collection and are exposed through
// the authenticated /lab-prices API. This helper loads the complete price
// list (all pages) and formats integer centavos as Philippine pesos.

(function () {
    'use strict';

    const PHP_FORMATTER = new Intl.NumberFormat('en-PH', {
        style: 'currency',
        currency: 'PHP',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });

    function formatCentavos(value) {
        const centavos = Number(value);

        if (!Number.isFinite(centavos)) {
            return PHP_FORMATTER.format(0);
        }

        return PHP_FORMATTER.format(centavos / 100);
    }

    function parsePesosToCentavos(value) {
        const normalized = String(value ?? '')
            .replace(/,/g, '')
            .trim();

        if (!normalized) {
            return null;
        }

        const pesos = Number(normalized);

        if (!Number.isFinite(pesos) || pesos < 0) {
            return null;
        }

        return Math.round(pesos * 100);
    }

    async function loadAllPrices() {
        const priceMap = new Map();

        let page = 1;
        let totalPages = 1;

        do {
            const response = await window.MediLinkAPI.request(
                `/lab-prices?page=${page}&limit=100`,
                { method: 'GET' }
            );

            const prices = response.data?.prices || [];

            prices.forEach((price) => {
                priceMap.set(String(price.test), price);
            });

            totalPages = response.data?.pagination?.totalPages || 1;
            page += 1;
        } while (page <= totalPages);

        return priceMap;
    }

    window.MediLinkLabPrices = {
        formatCentavos,
        parsePesosToCentavos,
        loadAllPrices
    };
})();

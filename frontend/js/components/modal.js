// ==========================================
// MEDILINK LABORATORY
// SHARED MODAL COMPONENT
// ==========================================
// Replaces native window.alert / window.confirm with accessible modals.
//   window.MediLinkModal.alert(message, title?)            -> Promise<void>
//   window.MediLinkModal.confirm(message, title?, opts?)   -> Promise<boolean>
//   window.MediLinkModal.show({...})                       -> Promise<value>

(function () {
    'use strict';

    let activeCleanup = null;

    function escapeHtml(value) {
        return String(value === undefined || value === null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function closeActive(result) {
        if (typeof activeCleanup === 'function') {
            const cleanup = activeCleanup;
            activeCleanup = null;
            cleanup(result);
        }
    }

    function show(options) {
        const opts = options || {};
        const title = opts.title || 'Notification';
        const message = opts.message === undefined || opts.message === null
            ? ''
            : String(opts.message);
        const kind = opts.kind || 'info'; // info | success | warning | error | confirm

        // Buttons: [{ label, value, variant }]
        const buttons = Array.isArray(opts.buttons) && opts.buttons.length
            ? opts.buttons
            : [{ label: 'OK', value: true, variant: 'btn-primary' }];

        // Close any currently open modal first.
        closeActive(undefined);

        return new Promise((resolve) => {
            const previouslyFocused = document.activeElement;

            const overlay = document.createElement('div');
            overlay.className = `medilink-modal-overlay ml-modal-kind-${kind}`;
            overlay.setAttribute('role', 'presentation');

            const titleId = `ml-modal-title-${Date.now()}`;
            const bodyId = `ml-modal-body-${Date.now()}`;

            const buttonsHtml = buttons.map((btn, index) => {
                const label = escapeHtml(btn.label || 'OK');
                const variant = escapeHtml(btn.variant || 'btn-primary');
                return `<button type="button" class="btn ${variant}" data-ml-action="${index}">${label}</button>`;
            }).join('');

            overlay.innerHTML = `
                <div class="medilink-modal" role="dialog" aria-modal="true"
                     aria-labelledby="${titleId}" aria-describedby="${bodyId}">
                    <div class="medilink-modal-header">
                        <h3 class="medilink-modal-title" id="${titleId}">${escapeHtml(title)}</h3>
                        <button type="button" class="medilink-modal-close" data-ml-dismiss aria-label="Close">×</button>
                    </div>
                    <div class="medilink-modal-body" id="${bodyId}">
                        <p class="medilink-modal-message"></p>
                    </div>
                    <div class="medilink-modal-footer">${buttonsHtml}</div>
                </div>
            `;

            // Set message safely (preserve newlines, never inject HTML).
            overlay.querySelector('.medilink-modal-message').textContent = message;

            document.body.appendChild(overlay);

            const dialog = overlay.querySelector('.medilink-modal');
            const focusables = () => Array.from(
                overlay.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
            ).filter(el => !el.disabled && el.offsetParent !== null);

            function cleanup(result) {
                document.removeEventListener('keydown', onKeyDown, true);
                overlay.remove();
                if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
                    try { previouslyFocused.focus(); } catch (e) { /* ignore */ }
                }
                resolve(result);
            }

            function onKeyDown(event) {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    cleanup(opts.dismissValue !== undefined ? opts.dismissValue : false);
                    return;
                }

                // Simple focus trap.
                if (event.key === 'Tab') {
                    const items = focusables();
                    if (items.length === 0) return;
                    const first = items[0];
                    const last = items[items.length - 1];
                    if (event.shiftKey && document.activeElement === first) {
                        event.preventDefault();
                        last.focus();
                    } else if (!event.shiftKey && document.activeElement === last) {
                        event.preventDefault();
                        first.focus();
                    }
                }
            }

            // Button actions.
            overlay.querySelectorAll('[data-ml-action]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const index = Number(btn.getAttribute('data-ml-action'));
                    const choice = buttons[index] || {};
                    cleanup(choice.value);
                });
            });

            // Close (X) button -> dismiss.
            const closeBtn = overlay.querySelector('[data-ml-dismiss]');
            if (closeBtn) {
                closeBtn.addEventListener('click', () =>
                    cleanup(opts.dismissValue !== undefined ? opts.dismissValue : false)
                );
            }

            // Backdrop click -> dismiss (not when clicking inside dialog).
            overlay.addEventListener('mousedown', (event) => {
                if (event.target === overlay) {
                    cleanup(opts.dismissValue !== undefined ? opts.dismissValue : false);
                }
            });

            document.addEventListener('keydown', onKeyDown, true);

            activeCleanup = cleanup;

            // Focus the first action button (or dialog).
            window.requestAnimationFrame(() => {
                const items = focusables();
                const target = items.find(el => el.classList.contains('medilink-modal-close') === false) || items[0] || dialog;
                if (target && typeof target.focus === 'function') target.focus();
            });
        });
    }

    function alert(message, title, kind) {
        return show({
            title: title || 'Notice',
            message,
            kind: kind || 'info',
            buttons: [{ label: 'OK', value: true, variant: 'btn-primary' }],
            dismissValue: true
        }).then(() => undefined);
    }

    function confirm(message, title, opts) {
        const options = opts || {};
        return show({
            title: title || 'Please confirm',
            message,
            kind: options.kind || 'confirm',
            buttons: [
                { label: options.cancelLabel || 'Cancel', value: false, variant: 'btn-outline' },
                { label: options.confirmLabel || 'Confirm', value: true, variant: options.confirmVariant || 'btn-primary' }
            ],
            dismissValue: false
        }).then(result => result === true);
    }

    window.MediLinkModal = {
        show,
        alert,
        confirm
    };

    // Defensive: never fall back to native blocking alerts.
    // (Call sites use MediLinkModal.alert; this keeps any stragglers styled.)
    // NOTE: native confirm cannot be emulated synchronously, so it is not overridden.
    if (typeof window.alert === 'function') {
        window.alert = function (message) {
            return alert(message);
        };
    }
})();

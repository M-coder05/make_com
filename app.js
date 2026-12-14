/**
 * User Details Form - app.js
 * Handles validation, image preview, CRUD for submitted user cards.
 */
(() => {
  'use strict';

  // --------------------------------------------------
  // State
  // --------------------------------------------------
  const STORAGE_KEY = 'user_details_entries_v1';
  /** @type {Array<{id:string, fullName:string, email:string, contact:string, imageUrl:string, createdAt:number}>} */
  let entries = [];
  let editingId = null;
  let pendingDeleteId = null;
  let previewToken = 0; // guards against stale async preview loads
  let isSubmitting = false;

  // --------------------------------------------------
  // Elements
  // --------------------------------------------------
  const form = document.getElementById('user-form');
  const entryIdInput = document.getElementById('entry-id');
  const fullNameInput = document.getElementById('fullName');
  const emailInput = document.getElementById('email');
  const contactInput = document.getElementById('contact');
  const imageUrlInput = document.getElementById('imageUrl');
  const submitBtn = document.getElementById('submit-btn');
  const resetBtn = document.getElementById('reset-btn');
  const formFeedback = document.getElementById('form-feedback');
  const formModeLabel = document.getElementById('form-mode-label');
  const formHeading = document.getElementById('form-heading');

  const previewFrame = document.getElementById('preview-frame');
  const previewImg = document.getElementById('image-preview');
  const previewPlaceholder = document.getElementById('preview-placeholder');
  const previewError = document.getElementById('preview-error');

  const cardsContainer = document.getElementById('cards-container');
  const countBadge = document.getElementById('count-badge');

  const deleteModal = document.getElementById('delete-modal');
  const deleteModalName = document.getElementById('delete-modal-name');
  const confirmDeleteBtn = document.getElementById('confirm-delete-btn');
  const cancelDeleteBtn = document.getElementById('cancel-delete-btn');

  const errFullName = document.getElementById('err-fullName');
  const errEmail = document.getElementById('err-email');
  const errContact = document.getElementById('err-contact');
  const errImageUrl = document.getElementById('err-imageUrl');

  // --------------------------------------------------
  // Utilities
  // --------------------------------------------------
  function uid() {
    return 'u_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function escapeHTML(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeUrl(url) {
    const trimmed = String(url).trim();
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.href;
      }
    } catch (_) {
      /* invalid */
    }
    return '';
  }

  function normalizeName(name) {
    return String(name).trim().replace(/\s+/g, ' ');
  }

  function normalizeEmail(email) {
    return String(email).trim().toLowerCase();
  }

  function getInitials(name) {
    const parts = normalizeName(name).split(' ').filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function formatPhone(number) {
    const n = String(number).replace(/\D/g, '');
    if (n.length === 10) {
      return '+91 ' + n.slice(0, 5) + ' ' + n.slice(5);
    }
    return '+91 ' + n;
  }

  // --------------------------------------------------
  // Storage
  // --------------------------------------------------
  function loadEntries() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(isValidEntryShape);
    } catch (_) {
      return [];
    }
  }

  function isValidEntryShape(item) {
    return item && typeof item === 'object'
      && typeof item.id === 'string'
      && typeof item.fullName === 'string'
      && typeof item.email === 'string'
      && typeof item.contact === 'string'
      && typeof item.imageUrl === 'string';
  }

  function saveEntries() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
    } catch (_) {
      // Storage may be unavailable (private mode/quota). The app still works in-memory.
    }
  }

  // --------------------------------------------------
  // Validation
  // --------------------------------------------------
  function setFieldError(input, errorEl, message) {
    if (message) {
      input.classList.add('has-error');
      input.classList.remove('is-valid');
      errorEl.textContent = message;
      errorEl.classList.add('show');
      input.setAttribute('aria-invalid', 'true');
    } else {
      input.classList.remove('has-error');
      errorEl.textContent = '';
      errorEl.classList.remove('show');
      input.removeAttribute('aria-invalid');
    }
  }

  function clearFieldError(input, errorEl) {
    input.classList.remove('has-error');
    input.classList.remove('is-valid');
    errorEl.textContent = '';
    errorEl.classList.remove('show');
    input.removeAttribute('aria-invalid');
  }

  function markValid(input) {
    input.classList.remove('has-error');
    input.classList.add('is-valid');
    input.removeAttribute('aria-invalid');
  }

  function validateFullName(showError) {
    const value = normalizeName(fullNameInput.value);
    let message = '';
    if (!value) {
      message = 'Full name is required.';
    } else if (value.length < 2) {
      message = 'Please enter a full name (at least 2 characters).';
    } else if (value.length > 60) {
      message = 'Full name is too long (maximum 60 characters).';
    } else if (!/^[A-Za-zÀ-ÖØ-öø-ÿ.'\- ]+$/.test(value)) {
      message = 'Name can contain letters, spaces, apostrophes, periods, and hyphens only.';
    } else if (!/[A-Za-zÀ-ÖØ-öø-ÿ]/.test(value)) {
      message = 'Please enter a valid name.';
    }

    if (showError) {
      setFieldError(fullNameInput, errFullName, message);
      if (!message) markValid(fullNameInput);
    }
    return { valid: !message, value, message };
  }

  function validateEmail(showError) {
    const value = normalizeEmail(emailInput.value);
    let message = '';
    // Practical email pattern: local@domain.tld
    const emailPattern = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
    if (!value) {
      message = 'Email ID is required.';
    } else if (!emailPattern.test(value)) {
      message = 'Please enter a valid email address (e.g. name@example.com).';
    }

    if (showError) {
      setFieldError(emailInput, errEmail, message);
      if (!message) markValid(emailInput);
    }
    return { valid: !message, value, message };
  }

  function validateContact(showError) {
    const raw = String(contactInput.value).trim();
    const digits = raw.replace(/\D/g, '');
    let message = '';
    if (!raw) {
      message = 'Contact number is required.';
    } else if (!/^\d+$/.test(raw)) {
      message = 'Contact number must contain digits only.';
    } else if (digits.length !== 10) {
      message = 'Please enter a 10-digit mobile number.';
    } else if (!/^[6-9]\d{9}$/.test(digits)) {
      message = 'Enter a valid Indian mobile number (starts with 6, 7, 8, or 9).';
    }

    if (showError) {
      setFieldError(contactInput, errContact, message);
      if (!message) markValid(contactInput);
    }
    return { valid: !message, value: digits, message };
  }

  function isValidImageUrlFormat(urlString) {
    const trimmed = String(urlString).trim();
    if (!trimmed) return { valid: false, message: 'Image URL is required.' };

    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch (_) {
      return { valid: false, message: 'Please enter a valid URL (e.g. https://example.com/photo.jpg).' };
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, message: 'URL must start with http:// or https://.' };
    }

    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return { valid: false, message: 'Please enter a valid image URL with a domain name.' };
    }

    // Accept common image URL patterns (with extension) OR URLs without an extension
    // (many CDNs serve images without extensions). We do a soft check: if there is a
    // file-like extension, it should be an image extension. If not, we allow it.
    const pathname = parsed.pathname.toLowerCase();
    const hasExtension = /\.([a-z0-9]{2,5})$/i.test(pathname.split('?')[0]);
    if (hasExtension) {
      const allowed = /\.(jpg|jpeg|png|gif|webp|avif|bmp|svg)$/i;
      if (!allowed.test(pathname.split('?')[0])) {
        return { valid: false, message: 'Please use an image URL ending in .jpg, .png, .gif, .webp, .avif, or .svg.' };
      }
    }

    return { valid: true, message: '', value: parsed.href };
  }

  function validateImageUrl(showError) {
    const result = isValidImageUrlFormat(imageUrlInput.value);
    if (showError) {
      setFieldError(imageUrlInput, errImageUrl, result.message);
      if (result.valid) markValid(imageUrlInput);
    }
    return { valid: result.valid, value: result.valid ? result.value : String(imageUrlInput.value).trim(), message: result.message };
  }

  function validateForm(showErrors) {
    const nameR = validateFullName(showErrors);
    const emailR = validateEmail(showErrors);
    const contactR = validateContact(showErrors);
    const imageR = validateImageUrl(showErrors);

    const firstInvalid = [nameR, emailR, contactR, imageR].find(r => !r.valid);
    return {
      valid: nameR.valid && emailR.valid && contactR.valid && imageR.valid,
      values: {
        fullName: nameR.value,
        email: emailR.value,
        contact: contactR.value,
        imageUrl: imageR.value
      },
      firstInvalid
    };
  }

  // --------------------------------------------------
  // Feedback
  // --------------------------------------------------
  function showFeedback(message, type) {
    const iconSuccess = '<svg class="feedback-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>';
    const iconError = '<svg class="feedback-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
    const icon = type === 'success' ? iconSuccess : iconError;
    formFeedback.className = 'feedback show ' + (type === 'success' ? 'success' : 'error');
    formFeedback.innerHTML = icon + '<span>' + escapeHTML(message) + '</span>';
  }

  function clearFeedback() {
    formFeedback.className = 'feedback';
    formFeedback.innerHTML = '';
  }

  // --------------------------------------------------
  // Submit state + server field errors
  // --------------------------------------------------
  function setSubmitting(active) {
    isSubmitting = active;
    submitBtn.disabled = active;
    submitBtn.setAttribute('aria-disabled', active ? 'true' : 'false');
    resetBtn.disabled = active;

    const textEl = submitBtn.querySelector('.btn-text');
    const arrowEl = submitBtn.querySelector('.btn-arrow');
    let spinnerEl = submitBtn.querySelector('.btn-spinner');

    if (active) {
      textEl.textContent = 'Submitting…';
      if (!spinnerEl) {
        spinnerEl = document.createElement('span');
        spinnerEl.className = 'btn-spinner';
        spinnerEl.setAttribute('aria-hidden', 'true');
        if (arrowEl) arrowEl.after(spinnerEl);
        else submitBtn.appendChild(spinnerEl);
      }
      if (arrowEl) arrowEl.style.display = 'none';
    } else {
      textEl.textContent = editingId ? 'Update details' : 'Submit';
      if (spinnerEl) spinnerEl.remove();
      if (arrowEl) arrowEl.style.display = '';
    }
  }

  function applyServerFieldErrors(fieldErrors) {
    const map = {
      name: { input: fullNameInput, errorEl: errFullName },
      email: { input: emailInput, errorEl: errEmail },
      contact: { input: contactInput, errorEl: errContact },
      image_url: { input: imageUrlInput, errorEl: errImageUrl }
    };

    Object.keys(fieldErrors).forEach((key) => {
      const target = map[key];
      if (!target) return;
      setFieldError(target.input, target.errorEl, fieldErrors[key]);
    });
  }

  // --------------------------------------------------
  // Image preview
  // --------------------------------------------------
  function resetPreview() {
    previewToken++;
    previewFrame.classList.remove('has-image', 'has-error');
    previewImg.removeAttribute('src');
    previewImg.alt = 'Profile preview';
  }

  function showPreviewLoading() {
    previewFrame.classList.remove('has-image', 'has-error');
    // keep placeholder visible while loading
  }

  function showPreviewImage(url, altName) {
    const token = ++previewToken;
    showPreviewLoading();

    const testImg = new Image();
    testImg.onload = function () {
      if (token !== previewToken) return;
      previewImg.src = url;
      previewImg.alt = altName ? ('Profile photo of ' + altName) : 'Profile preview';
      previewFrame.classList.add('has-image');
      previewFrame.classList.remove('has-error');
    };
    testImg.onerror = function () {
      if (token !== previewToken) return;
      previewImg.removeAttribute('src');
      previewFrame.classList.remove('has-image');
      previewFrame.classList.add('has-error');
    };
    testImg.src = url;
  }

  function handleImageUrlChange() {
    const raw = imageUrlInput.value.trim();
    if (!raw) {
      resetPreview();
      return;
    }

    const result = isValidImageUrlFormat(raw);
    if (result.valid) {
      const name = normalizeName(fullNameInput.value);
      showPreviewImage(result.value, name);
    } else {
      // Don't show broken-image state while the user is still typing an invalid URL.
      // Just reset to placeholder; the error message is handled by validation on blur/submit.
      resetPreview();
    }
  }

  // --------------------------------------------------
  // Form mode (add / edit)
  // --------------------------------------------------
  function setAddMode() {
    editingId = null;
    entryIdInput.value = '';
    formModeLabel.textContent = 'New entry';
    formHeading.textContent = 'Add user details';
    submitBtn.querySelector('.btn-text').textContent = 'Submit';
    resetBtn.textContent = 'Clear form';
    form.reset();
    clearAllErrors();
    clearFeedback();
    resetPreview();
    syncEditingCardHighlight();
    setSubmitting(false);
  }

  function setEditMode(entry) {
    editingId = entry.id;
    entryIdInput.value = entry.id;
    formModeLabel.textContent = 'Editing';
    formHeading.textContent = 'Edit user details';
    submitBtn.querySelector('.btn-text').textContent = 'Update details';
    resetBtn.textContent = 'Cancel edit';

    fullNameInput.value = entry.fullName;
    emailInput.value = entry.email;
    contactInput.value = entry.contact;
    imageUrlInput.value = entry.imageUrl;

    clearAllErrors();
    clearFeedback();
    showPreviewImage(entry.imageUrl, entry.fullName);
    syncEditingCardHighlight();
    setSubmitting(false);

    // Bring the form into view on small screens
    const formPanel = document.querySelector('.form-panel');
    if (formPanel) {
      formPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    window.setTimeout(() => fullNameInput.focus({ preventScroll: true }), 250);
  }

  function clearAllErrors() {
    clearFieldError(fullNameInput, errFullName);
    clearFieldError(emailInput, errEmail);
    clearFieldError(contactInput, errContact);
    clearFieldError(imageUrlInput, errImageUrl);
  }

  function syncEditingCardHighlight() {
    const cards = cardsContainer.querySelectorAll('.user-card[data-id]');
    cards.forEach(card => {
      const isEditing = editingId && card.getAttribute('data-id') === editingId;
      card.classList.toggle('is-editing', !!isEditing);
    });
  }

  // --------------------------------------------------
  // Rendering
  // --------------------------------------------------
  function render() {
    countBadge.textContent = String(entries.length);
    countBadge.setAttribute('aria-label', entries.length + (entries.length === 1 ? ' saved profile' : ' saved profiles'));

    if (entries.length === 0) {
      cardsContainer.innerHTML = `
        <div class="empty-state" id="empty-state">
          <div class="empty-illustration" aria-hidden="true">
            <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round">
              <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>
              <rect x="8" y="2" width="8" height="4" rx="1" ry="1"/>
              <line x1="9" y1="12" x2="15" y2="12"/>
              <line x1="9" y1="16" x2="13" y2="16"/>
            </svg>
          </div>
          <h3 class="empty-title">No profiles yet</h3>
          <p class="empty-text">Submitted user details will appear here as cards. Fill out the form to add the first one.</p>
        </div>
      `;
      return;
    }

    // Newest first for visibility
    const sorted = entries.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    cardsContainer.innerHTML = sorted.map(entry => buildCardHTML(entry)).join('');
    syncEditingCardHighlight();
  }

  function buildCardHTML(entry) {
    const safeName = escapeHTML(entry.fullName);
    const safeEmail = escapeHTML(entry.email);
    const safeContact = escapeHTML(formatPhone(entry.contact));
    const safeUrl = escapeHTML(entry.imageUrl);
    const safeUrlHref = sanitizeUrl(entry.imageUrl);
    const initials = escapeHTML(getInitials(entry.fullName));
    const isEditing = editingId === entry.id;

    const avatarHtml = safeUrlHref
      ? `<img class="card-avatar" src="${escapeHTML(safeUrlHref)}" alt="Photo of ${safeName}" loading="lazy" data-fallback="${initials}">`
      : `<div class="card-avatar-fallback" aria-label="No photo for ${safeName}">${initials}</div>`;

    // Show a shorter display URL
    let displayUrl = entry.imageUrl;
    try {
      const u = new URL(entry.imageUrl);
      displayUrl = u.hostname + (u.pathname.length > 24 ? u.pathname.slice(0, 24) + '…' : u.pathname);
    } catch (_) {
      if (displayUrl.length > 40) displayUrl = displayUrl.slice(0, 40) + '…';
    }

    return `
      <article class="user-card ${isEditing ? 'is-editing' : ''}" data-id="${escapeHTML(entry.id)}">
        ${avatarHtml}
        <div class="card-body">
          <div class="card-top">
            <div class="card-name-wrap">
              <h3 class="card-name">${safeName}</h3>
            </div>
            <span class="card-badge"><span class="card-badge-dot" aria-hidden="true"></span>Saved</span>
          </div>

          <div class="card-details">
            <div class="detail-row">
              <span class="detail-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>
              </span>
              <span class="detail-text"><a href="mailto:${safeEmail}">${safeEmail}</a></span>
            </div>
            <div class="detail-row">
              <span class="detail-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.69 12.21 19.79 19.79 0 0 1 1.61 3.54 2 2 0 0 1 3.6 1.34h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L7.91 9a16 16 0 0 0 6.09 6.09l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
              </span>
              <span class="detail-text"><a href="tel:+91${escapeHTML(entry.contact)}">${safeContact}</a></span>
            </div>
            <div class="detail-row">
              <span class="detail-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
              </span>
              <span class="detail-text">
                ${safeUrlHref ? `<a href="${escapeHTML(safeUrlHref)}" target="_blank" rel="noopener noreferrer" title="${safeUrl}">${escapeHTML(displayUrl)}</a>` : safeUrl}
              </span>
            </div>
          </div>

          <div class="card-divider"></div>

          <div class="card-actions">
            <button type="button" class="icon-btn icon-btn-edit" data-action="edit" data-id="${escapeHTML(entry.id)}" aria-label="Edit ${safeName}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
              <span>Edit</span>
            </button>
            <button type="button" class="icon-btn icon-btn-delete" data-action="delete" data-id="${escapeHTML(entry.id)}" aria-label="Delete ${safeName}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
              <span>Delete</span>
            </button>
          </div>
        </div>
      </article>
    `;
  }

  // --------------------------------------------------
  // Card image fallback (for broken avatar URLs)
  // --------------------------------------------------
  function handleCardImageError(img) {
    const initials = img.getAttribute('data-fallback') || '?';
    const fallback = document.createElement('div');
    fallback.className = 'card-avatar-fallback';
    fallback.setAttribute('aria-hidden', 'true');
    fallback.textContent = initials;
    img.replaceWith(fallback);
  }

  // --------------------------------------------------
  // CRUD actions
  // --------------------------------------------------
  async function handleSubmit(e) {
    e.preventDefault();
    if (isSubmitting) return;
    clearFeedback();

    const result = validateForm(true);
    if (!result.valid) {
      showFeedback('Please fix the highlighted fields before submitting.', 'error');
      // Focus the first invalid field
      const fieldOrder = [
        { ok: validateFullName(false).valid, el: fullNameInput },
        { ok: validateEmail(false).valid, el: emailInput },
        { ok: validateContact(false).valid, el: contactInput },
        { ok: validateImageUrl(false).valid, el: imageUrlInput }
      ];
      const first = fieldOrder.find(f => !f.ok);
      if (first) first.el.focus();
      return;
    }

    const values = {
      fullName: result.values.fullName,
      email: result.values.email,
      contact: result.values.contact,
      imageUrl: result.values.imageUrl
    };

    // Edit mode keeps its existing local-update behaviour (no new webhook entry).
    if (editingId) {
      const idx = entries.findIndex(en => en.id === editingId);
      if (idx !== -1) {
        entries[idx] = { ...entries[idx], ...values };
        saveEntries();
        render();
        setAddMode();
        showFeedback('User details updated successfully.', 'success');
        formFeedback.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }
      // If entry was missing (edge case), fall back to a new submission.
    }

    // New submission: send to our own backend, which forwards to Make.com.
    // The webhook URL itself never reaches the browser.
    const payload = {
      name: values.fullName,
      email: values.email,
      contact: values.contact,
      image_url: values.imageUrl
    };

    setSubmitting(true);

    try {
      const response = await fetch('/api/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await response.json().catch(() => null);

      if (!response.ok || !data || data.ok !== true) {
        const serverFields = data && data.error && data.error.fields;
        if (serverFields && typeof serverFields === 'object') {
          applyServerFieldErrors(serverFields);
        }

        const message =
          (data && data.error && data.error.message) ||
          'We could not submit your details. Please try again.';
        showFeedback(message, 'error');
        return;
      }

      const newEntry = {
        id: uid(),
        ...values,
        createdAt: Date.now()
      };
      entries.push(newEntry);
      saveEntries();
      render();
      setAddMode();
      showFeedback('Details submitted successfully.', 'success');
      formFeedback.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (_) {
      showFeedback(
        'We could not reach the server. Check your connection and try again.',
        'error'
      );
    } finally {
      setSubmitting(false);
    }
  }

  function startEdit(id) {
    const entry = entries.find(en => en.id === id);
    if (!entry) return;
    setEditMode(entry);
  }

  function openDeleteModal(id) {
    const entry = entries.find(en => en.id === id);
    if (!entry) return;
    pendingDeleteId = id;
    deleteModalName.textContent = entry.fullName;
    deleteModal.classList.add('show');
    deleteModal.setAttribute('aria-hidden', 'false');
    // Focus the cancel button for safety
    window.setTimeout(() => cancelDeleteBtn.focus(), 30);
  }

  function closeDeleteModal() {
    pendingDeleteId = null;
    deleteModal.classList.remove('show');
    deleteModal.setAttribute('aria-hidden', 'true');
  }

  function confirmDelete() {
    if (!pendingDeleteId) {
      closeDeleteModal();
      return;
    }
    const entry = entries.find(en => en.id === pendingDeleteId);
    const name = entry ? entry.fullName : 'User';
    const wasEditing = editingId === pendingDeleteId;

    entries = entries.filter(en => en.id !== pendingDeleteId);
    saveEntries();
    render();
    closeDeleteModal();

    if (wasEditing) {
      setAddMode();
    }
    showFeedback(name + "'s details were deleted.", 'success');
  }

  // --------------------------------------------------
  // Event wiring
  // --------------------------------------------------
  function bindEvents() {
    // Form submit
    form.addEventListener('submit', handleSubmit);

    // Reset / cancel edit
    resetBtn.addEventListener('click', () => {
      setAddMode();
      fullNameInput.focus();
    });

    // Live-ish validation: validate on blur, clear error on input
    fullNameInput.addEventListener('blur', () => {
      if (fullNameInput.value.trim()) validateFullName(true);
    });
    fullNameInput.addEventListener('input', () => {
      if (errFullName.classList.contains('show')) validateFullName(true);
    });

    emailInput.addEventListener('blur', () => {
      if (emailInput.value.trim()) validateEmail(true);
    });
    emailInput.addEventListener('input', () => {
      if (errEmail.classList.contains('show')) validateEmail(true);
    });

    contactInput.addEventListener('blur', () => {
      if (contactInput.value.trim()) validateContact(true);
    });
    contactInput.addEventListener('input', () => {
      // Enforce digits-only and max length gently
      const cleaned = contactInput.value.replace(/\D/g, '').slice(0, 10);
      if (contactInput.value !== cleaned) {
        contactInput.value = cleaned;
      }
      if (errContact.classList.contains('show')) validateContact(true);
    });

    imageUrlInput.addEventListener('blur', () => {
      if (imageUrlInput.value.trim()) {
        const r = validateImageUrl(true);
        if (r.valid) handleImageUrlChange();
      }
    });
    imageUrlInput.addEventListener('input', () => {
      if (errImageUrl.classList.contains('show')) validateImageUrl(true);
      // Update preview as the user types (debounced)
      debouncePreview();
    });

    // Update preview alt when name changes (if a valid preview is showing)
    fullNameInput.addEventListener('input', () => {
      const name = normalizeName(fullNameInput.value);
      if (previewFrame.classList.contains('has-image') && name) {
        previewImg.alt = 'Profile photo of ' + name;
      }
    });

    // Card actions (event delegation)
    cardsContainer.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      const id = btn.getAttribute('data-id');
      if (!id) return;
      if (action === 'edit') startEdit(id);
      if (action === 'delete') openDeleteModal(id);
    });

    // Handle broken images inside cards
    cardsContainer.addEventListener('error', (e) => {
      const target = e.target;
      if (target && target.tagName === 'IMG' && target.classList.contains('card-avatar')) {
        handleCardImageError(target);
      }
    }, true);

    // Modal controls
    confirmDeleteBtn.addEventListener('click', confirmDelete);
    cancelDeleteBtn.addEventListener('click', closeDeleteModal);

    // Close modal on overlay click
    deleteModal.addEventListener('click', (e) => {
      if (e.target === deleteModal) closeDeleteModal();
    });

    // Keyboard handling for modal
    document.addEventListener('keydown', (e) => {
      if (!deleteModal.classList.contains('show')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeDeleteModal();
      }
      // Basic focus trap within modal
      if (e.key === 'Tab') {
        trapFocus(e, deleteModal);
      }
    });
  }

  // Debounce preview updates while typing
  let previewTimer = null;
  function debouncePreview() {
    window.clearTimeout(previewTimer);
    previewTimer = window.setTimeout(() => {
      handleImageUrlChange();
    }, 400);
  }

  function trapFocus(e, container) {
    const focusable = container.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
    const list = Array.prototype.filter.call(focusable, (el) => !el.disabled && el.offsetParent !== null);
    if (list.length === 0) return;
    const first = list[0];
    const last = list[list.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first) {
        e.preventDefault();
        last.focus();
      }
    } else {
      if (document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  // --------------------------------------------------
  // Init
  // --------------------------------------------------
  function init() {
    entries = loadEntries();
    bindEvents();
    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();

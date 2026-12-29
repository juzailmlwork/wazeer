import { useState, useEffect, useMemo } from 'react';
import api from '../../api/index.js';
import { useAuth } from '../../context/AuthContext.jsx';
import useIsNarrow from '../../hooks/useIsNarrow.js';
import useDraft from '../../hooks/useDraft.js';
import SearchableSelect from '../SearchableSelect.jsx';
import { oneDecimalInput, wholeInput, round1, roundRs, round2, fmtRs } from '../../utils/numbers.js';

export default function BuyTab() {
  const { user } = useAuth();
  const [materials, setMaterials] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  // The cart, party, date and yard survive a page reload (see hooks/useDraft.js), so a
  // phone waking up or a dropped connection no longer loses a half-built buy.
  const draftKey = `buy:${user?.username || ''}`;
  const [cart, setCart] = useDraft(`${draftKey}:cart`, []);
  // On a phone this panel sits above the material grid, so it starts collapsed and the
  // bar carries the running count and total. On a desktop it is a side panel that blocks
  // nothing, so it always stays open and the toggle is not rendered at all.
  const narrow = useIsNarrow(900);
  const [cartCollapsed, setCartCollapsed] = useState(true);
  const showCart = !narrow || !cartCollapsed;
  const [selectedSupplier, setSelectedSupplier] = useDraft(`${draftKey}:party`, '');
  const [modal, setModal] = useState(null);
  const [weight, setWeight] = useState('');
  const [overridePrice, setOverridePrice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [search, setSearch] = useState('');
  // The date and yard still reset when leaving the tab, as before; only a reload keeps them.
  const [txDate, setTxDate] = useDraft(`${draftKey}:date`, () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  }, { forgetOnLeave: true });
  const [yard, setYard] = useDraft(`${draftKey}:yard`, 'hospital', { forgetOnLeave: true });

  useEffect(() => { fetchData(); }, []);

  const fetchData = async () => {
    try {
      const [matRes, supRes] = await Promise.all([api.get('/materials'), api.get('/suppliers')]);
      setMaterials(matRes.data);
      setSuppliers(supRes.data);
      const other = supRes.data.find((s) => s.name === 'Other');
      // Default to Other, unless a saved draft already picked someone.
      if (other) setSelectedSupplier((cur) => cur || other._id);
    } finally {
      setLoading(false);
    }
  };

  const openModal = (material) => {
    setModal({ material });
    setWeight('');
    setOverridePrice('');
  };

  const closeModal = () => {
    setModal(null);
    setWeight('');
    setOverridePrice('');
  };

  const calculatedPrice = useMemo(() => {
    // Whole rupees: prices carry no cents.
    if (!modal || !weight) return '0';
    return String(roundRs(Number(weight) * modal.material.buyingPrice));
  }, [modal, weight]);

  const grandTotal = useMemo(
    () => cart.reduce((sum, item) => sum + (Number(item.totalPrice) || 0), 0),
    [cart]
  );

  const addToCart = () => {
    if (!weight || Number(weight) <= 0) return;
    const totalPrice = roundRs(overridePrice !== '' ? overridePrice : calculatedPrice);
    const addWeight = round1(weight);
    const existing = cart.findIndex((item) => item.materialId === modal.material._id);

    if (existing >= 0) {
      const updated = [...cart];
      const mergedWeight = round1(Number(updated[existing].weight) + addWeight);
      const mergedTotal = roundRs((Number(updated[existing].totalPrice) || 0) + totalPrice);
      updated[existing] = {
        ...updated[existing],
        weight: mergedWeight,
        totalPrice: mergedTotal,
        pricePerKg: mergedWeight > 0 ? mergedTotal / mergedWeight : 0,
      };
      setCart(updated);
    } else {
      setCart([
        ...cart,
        {
          materialId: modal.material._id,
          materialName: modal.material.name,
          weight: addWeight,
          pricePerKg: addWeight > 0 ? totalPrice / addWeight : modal.material.buyingPrice,
          unit: modal.material.unit,
          totalPrice,
        },
      ]);
    }
    closeModal();
  };

  const clearCart = () => {
    if (!window.confirm('Remove every item from this transaction?')) return;
    setCart([]);
  };

  const removeFromCart = (materialId) => {
    setCart((prev) => prev.filter((item) => item.materialId !== materialId));
  };

  // The stored rate is derived from the two figures actually typed, so it can never
  // contradict them. Until now editing the total left pricePerKg at the material's list
  // price, which is why most historical line items carry a rate that does not multiply
  // out to their own total.
  const rateFor = (weight, totalPrice) => {
    const w = Number(weight);
    return w > 0 ? Number(totalPrice) / w : 0;
  };

  const updateCartItemPrice = (materialId, newPrice) => {
    setCart((prev) =>
      prev.map((item) =>
        item.materialId === materialId
          ? { ...item, totalPrice: wholeInput(newPrice), pricePerKg: rateFor(item.weight, wholeInput(newPrice)) }
          : item
      )
    );
  };

  // Changing a weight keeps the agreed rate and lets the total follow, which is what
  // correcting a reading on the scale means. The total stays editable on its own after.
  const updateCartItemWeight = (materialId, newWeight) => {
    setCart((prev) =>
      prev.map((item) => {
        if (item.materialId !== materialId) return item;
        const typed = oneDecimalInput(newWeight);
        const w = Number(typed);
        const rate = Number(item.pricePerKg) || 0;
        return {
          ...item,
          weight: typed,
          totalPrice: w > 0 ? roundRs(w * rate) : 0,
        };
      })
    );
  };

  const completeTransaction = async () => {
    if (cart.length === 0) return;
    setSaving(true);
    try {
      const supplier = suppliers.find((s) => s._id === selectedSupplier);
      await api.post('/transactions', {
        items: cart.map((item) => ({
          material: item.materialId,
          materialName: item.materialName,
          weight: round1(item.weight),
          // The rate is an average of the two typed figures, so it keeps 2 decimals.
          pricePerKg: round2(item.pricePerKg),
          totalPrice: roundRs(item.totalPrice),
          unit: item.unit,
        })),
        supplier: selectedSupplier || null,
        supplierName: supplier?.name || null,
        grandTotal: roundRs(grandTotal),
        createdBy: user.username,
        transactionDate: txDate,
        yard,
      });
      setCart([]);
      const other = suppliers.find((s) => s.name === 'Other');
      setSelectedSupplier(other?._id || '');
      setSuccessMsg('Transaction completed successfully!');
      setTimeout(() => setSuccessMsg(''), 3000);
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to complete transaction');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="empty-state">Loading materials...</div>;

  return (
    <div className="split-rev" style={{ '--split-col': '340px' }}>
      {/* Materials Grid */}
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
          <h2 style={{ fontSize: 16, fontWeight: 600 }}>Select Materials</h2>
          <input
            type="text"
            placeholder="Search..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: 200, marginBottom: 0 }}
          />
        </div>
        {materials.length === 0 ? (
          <div className="card">
            <div className="empty-state">No materials available. Add materials in the Items tab.</div>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 12 }}>
            {materials.filter((m) => m.name.toLowerCase().includes(search.toLowerCase())).map((m) => (
              <button
                key={m._id}
                className="material-card"
                onClick={() => openModal(m)}
              >
                <img src="/logo-mark.png" alt="" width={30} height={29} style={{ display: 'block', margin: '0 auto 8px' }} />
                <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--text)', marginBottom: 4 }}>{m.name}</div>
                <div style={{ fontSize: 12, color: 'var(--primary-dark)', fontWeight: 500 }}>
                  {Number(m.buyingPrice).toLocaleString('en-US', { minimumFractionDigits: 2 })} / kg
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Cart */}
      <div className="card" style={{ position: 'sticky', top: 76 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: showCart ? 16 : 0 }}>
          {narrow ? (
            <button
              type="button"
              onClick={() => setCartCollapsed((v) => !v)}
              aria-expanded={!cartCollapsed}
              style={{
                flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8,
                background: 'none', border: 'none', padding: 0, textAlign: 'left',
              }}
            >
              <span style={{ fontSize: 11, color: 'var(--text-muted)', transition: 'transform 0.15s', transform: cartCollapsed ? 'none' : 'rotate(90deg)' }}>▶</span>
              <span style={{ fontSize: 16, fontWeight: 600 }}>Transaction</span>
              {cart.length > 0 && (
                <span style={{ marginLeft: 'auto', fontSize: 13, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                  {cart.length} item{cart.length === 1 ? '' : 's'}{' · '}
                  <strong style={{ color: 'var(--primary-dark)' }}>
                    {fmtRs(grandTotal)}
                  </strong>
                </span>
              )}
            </button>
          ) : (
            <h2 style={{ fontSize: 16, fontWeight: 600 }}>Transaction</h2>
          )}
          {showCart && cart.length > 0 && (
            <button className="btn-ghost btn-sm" onClick={clearCart}>Clear</button>
          )}
        </div>

        {showCart && (
          <>

        {successMsg && (
          <div style={{ background: 'var(--primary-light)', color: 'var(--primary-dark)', padding: '10px 12px', borderRadius: 8, marginBottom: 12, fontSize: 13, fontWeight: 500 }}>
            ✓ {successMsg}
          </div>
        )}

        {cart.length === 0 ? (
          <p style={{ color: 'var(--text-muted)', textAlign: 'center', padding: '24px 0', fontSize: 13 }}>
            Click a material to add it
          </p>
        ) : (
          <div className="cart-items" style={{ marginBottom: 16 }}>
            {cart.map((item) => (
              <div key={item.materialId} style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span style={{ fontWeight: 500 }}>{item.materialName}</span>
                  <button
                    onClick={() => removeFromCart(item.materialId)}
                    style={{ background: 'none', border: 'none', color: 'var(--danger)', cursor: 'pointer', fontSize: 16, padding: 0, lineHeight: 1 }}
                  >
                    ×
                  </button>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <input
                      type="number"
                      min="0"
                      step="0.1"
                      aria-label={`Weight of ${item.materialName}`}
                      value={item.weight}
                      onChange={(e) => updateCartItemWeight(item.materialId, e.target.value)}
                      style={{ width: 72, textAlign: 'right', padding: '4px 6px', fontSize: 13 }}
                    />
                    <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>{item.unit}</span>
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    aria-label={`Total for ${item.materialName}`}
                    value={item.totalPrice}
                    onChange={(e) => updateCartItemPrice(item.materialId, e.target.value)}
                    style={{ width: 90, textAlign: 'right', padding: '4px 8px', fontSize: 13, fontWeight: 600, color: 'var(--primary-dark)' }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="form-group" style={{ marginBottom: 14 }}>
          <label>Yard</label>
          <div style={{ display: 'flex', gap: 6 }}>
            {['hospital', 'nayawala'].map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setYard(v)}
                style={{
                  flex: 1, padding: '6px 0', borderRadius: 6, fontSize: 13,
                  fontWeight: yard === v ? 600 : 400,
                  background: yard === v ? 'var(--primary)' : 'transparent',
                  color: yard === v ? 'white' : 'var(--text-muted)',
                  border: yard === v ? 'none' : '1px solid var(--border)',
                  cursor: 'pointer', textTransform: 'capitalize',
                }}
              >
                {v}
              </button>
            ))}
          </div>
        </div>

        <div className="form-group" style={{ marginBottom: 14 }}>
          <label>Transaction Date</label>
          <input
            type="date"
            value={txDate}
            max={new Date().toISOString().slice(0, 10)}
            onChange={(e) => setTxDate(e.target.value)}
          />
        </div>

        <div className="form-group" style={{ marginBottom: 14 }}>
          <label>Supplier</label>
          {/* Type to filter, instead of scrolling the whole list on a phone. */}
          <SearchableSelect
            value={selectedSupplier}
            onChange={setSelectedSupplier}
            clearable={false}
            placeholder="— Select supplier —"
            options={suppliers.map((s) => ({ value: s._id, label: s.name }))}
          />
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0', borderTop: '2px solid var(--border)', marginBottom: 14 }}>
          <span style={{ fontWeight: 600 }}>Grand Total</span>
          <span style={{ fontWeight: 700, fontSize: 20, color: 'var(--primary-dark)' }}>
            {fmtRs(grandTotal)}
          </span>
        </div>

        <button
          className="btn-primary"
          style={{ width: '100%', padding: '10px' }}
          onClick={completeTransaction}
          disabled={cart.length === 0 || !selectedSupplier || saving}
        >
          {saving ? 'Processing...' : 'Complete Transaction'}
        </button>
          </>
        )}
      </div>

      {/* Weight Entry Modal */}
      {modal && (
        <div
          style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex',
            alignItems: 'center', justifyContent: 'center', zIndex: 999,
          }}
          onClick={(e) => e.target === e.currentTarget && closeModal()}
        >
          <form
            className="card"
            style={{ width: 340, boxShadow: 'var(--shadow-md)' }}
            onSubmit={(e) => { e.preventDefault(); addToCart(); }}
          >
            <h3 style={{ fontSize: 16, fontWeight: 600, marginBottom: 4 }}>{modal.material.name}</h3>
            <p style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 20 }}>
              Rate: {Number(modal.material.buyingPrice).toLocaleString('en-US', { minimumFractionDigits: 2 })} / kg
            </p>

            <div className="form-group" style={{ marginBottom: 12 }}>
              <label>Weight (kg)</label>
              <input
                type="number"
                placeholder="0.0"
                min="0"
                step="0.1"
                value={weight}
                onChange={(e) => { setWeight(oneDecimalInput(e.target.value)); setOverridePrice(''); }}
                autoFocus
              />
            </div>

            <div style={{ background: 'var(--bg)', borderRadius: 8, padding: '10px 12px', marginBottom: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                <span style={{ color: 'var(--text-muted)' }}>Calculated price</span>
                <span style={{ fontWeight: 600, color: 'var(--primary-dark)' }}>{calculatedPrice}</span>
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 20 }}>
              <label>Override Price <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>(optional)</span></label>
              <input
                type="number"
                placeholder={calculatedPrice}
                min="0"
                step="1"
                value={overridePrice}
                onChange={(e) => setOverridePrice(wholeInput(e.target.value))}
              />
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="submit"
                className="btn-primary"
                style={{ flex: 1 }}
                disabled={!weight || Number(weight) <= 0}
              >
                Add to Cart
              </button>
              {/* Without an explicit type this would default to submit and Cancel would
                  add the item instead of discarding it. */}
              <button type="button" className="btn-ghost" onClick={closeModal}>Cancel</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

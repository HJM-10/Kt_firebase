import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import PaymentModal from '../components/PaymentModal';

export default function CheckoutPage() {
  const booking = useLocation().state?.booking;
  const navigate = useNavigate();
  if (!booking?.paymentId) return <Navigate replace to="/my-bookings" />;
  return <PaymentModal isOpen choice booking={booking} paymentId={booking.paymentId}
    amount={booking.finalPrice} expiresAt={booking.expiresAt}
    onClose={() => navigate('/', { replace: true })} />;
}

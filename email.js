// src/services/email.js
const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT || '587'),
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

const BASE_STYLES = `
  font-family: 'Helvetica Neue', Arial, sans-serif;
  background: #0a0a1a;
  color: #fff;
`;

async function sendWelcomeEmail(email, name) {
  await transporter.sendMail({
    from: process.env.SMTP_FROM,
    to: email,
    subject: `Welcome to EventAxom, ${name}! 🎉`,
    html: `
<!DOCTYPE html>
<html>
<body style="${BASE_STYLES} margin:0; padding:0;">
  <div style="max-width:600px; margin:0 auto; padding:40px 20px;">
    <div style="text-align:center; margin-bottom:32px;">
      <h1 style="color:#e94560; font-size:36px; margin:0;">EventAxom</h1>
      <p style="color:#888; font-size:12px; letter-spacing:3px; margin:4px 0;">ASSAM'S EVENT PLATFORM</p>
    </div>
    <div style="background:#111126; border-radius:16px; padding:32px; border:1px solid #1e1e3a;">
      <h2 style="color:#fff; margin-top:0;">Welcome, ${name}! 🙏</h2>
      <p style="color:#aaa; line-height:1.6;">
        You're now part of EventAxom — Assam's #1 event discovery and ticketing platform.
        Discover amazing events happening across Guwahati, Dibrugarh, Jorhat, and beyond!
      </p>
      <div style="margin:24px 0; padding:20px; background:#1a1a2e; border-radius:12px; border-left:4px solid #e94560;">
        <p style="margin:0; color:#fff; font-weight:600;">🎪 Concerts • 🎭 Cultural Programs • 🏟️ Sports Events</p>
        <p style="margin:8px 0 0; color:#aaa; font-size:14px;">And much more happening near you!</p>
      </div>
      <a href="${process.env.FRONTEND_URL}/events" 
         style="display:block; text-align:center; background:#e94560; color:#fff; 
                padding:14px 32px; border-radius:8px; text-decoration:none; 
                font-weight:700; font-size:16px; margin-top:24px;">
        Explore Events Now →
      </a>
    </div>
    <p style="text-align:center; color:#555; font-size:12px; margin-top:24px;">
      © 2024 EventAxom. Made with ❤️ in Assam.
    </p>
  </div>
</body>
</html>
    `,
  });
}

async function sendTicketEmail(email, name, booking, tickets) {
  const ticketQRsHtml = tickets.map((ticket, i) => `
    <div style="background:#1a1a2e; border-radius:12px; padding:20px; margin:16px 0; border:1px solid #2a2a4a; text-align:center;">
      <p style="color:#e94560; font-weight:700; margin:0 0 8px;">Ticket ${i + 1} of ${tickets.length}</p>
      <p style="color:#888; font-size:12px; margin:0 0 16px; letter-spacing:1px;">${ticket.ticket_number}</p>
      <img src="${ticket.qr_code_url}" alt="QR Code" 
           style="width:200px; height:200px; border-radius:8px; border:4px solid #e94560;" />
      <p style="color:#aaa; font-size:11px; margin:8px 0 0;">Screenshot and save this QR code</p>
    </div>
  `).join('');

  await transporter.sendMail({
    from: process.env.SMTP_FROM,
    to: email,
    subject: `🎫 Your tickets are confirmed! ${booking.events?.title || ''}`,
    html: `
<!DOCTYPE html>
<html>
<body style="${BASE_STYLES} margin:0; padding:0;">
  <div style="max-width:600px; margin:0 auto; padding:40px 20px;">
    <div style="text-align:center; margin-bottom:32px;">
      <h1 style="color:#e94560; font-size:32px; margin:0;">EventAxom</h1>
    </div>
    
    <div style="background:#111126; border-radius:16px; padding:32px; border:1px solid #1e1e3a;">
      <h2 style="color:#4ecdc4; margin-top:0;">✅ Booking Confirmed!</h2>
      <p style="color:#aaa;">Hello ${name}, your tickets are ready!</p>
      
      <div style="background:#0a0a1a; border-radius:12px; padding:20px; margin:20px 0;">
        <table style="width:100%; border-collapse:collapse;">
          <tr><td style="color:#888; padding:6px 0; font-size:14px;">Booking Ref</td>
              <td style="color:#e94560; font-weight:700; text-align:right;">${booking.booking_ref}</td></tr>
          <tr><td style="color:#888; padding:6px 0; font-size:14px;">Event</td>
              <td style="color:#fff; font-weight:600; text-align:right;">${booking.events?.title || ''}</td></tr>
          <tr><td style="color:#888; padding:6px 0; font-size:14px;">Tickets</td>
              <td style="color:#fff; text-align:right;">${booking.quantity}</td></tr>
          <tr><td style="color:#888; padding:6px 0; font-size:14px;">Amount Paid</td>
              <td style="color:#4ecdc4; font-weight:700; text-align:right;">₹${booking.total_amount}</td></tr>
        </table>
      </div>
      
      <h3 style="color:#fff; border-bottom:1px solid #2a2a4a; padding-bottom:12px;">Your QR Tickets</h3>
      <p style="color:#aaa; font-size:14px;">Show these QR codes at entry. One QR = One person.</p>
      
      ${ticketQRsHtml}
      
      <div style="background:#1a3a1a; border-radius:8px; padding:16px; margin-top:24px;">
        <p style="color:#4ecdc4; margin:0; font-size:14px;">
          💡 <strong>Tip:</strong> Screenshot your QR codes. No internet required at entry.
        </p>
      </div>
    </div>
    
    <p style="text-align:center; color:#555; font-size:12px; margin-top:24px;">
      Questions? Contact us at support@eventaxom.in<br/>
      © 2024 EventAxom. Made with ❤️ in Assam.
    </p>
  </div>
</body>
</html>
    `,
  });
}

async function sendEventReminderEmail(email, name, event) {
  const eventDate = new Date(event.start_datetime).toLocaleDateString('en-IN', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });

  await transporter.sendMail({
    from: process.env.SMTP_FROM,
    to: email,
    subject: `⏰ Reminder: ${event.title} is tomorrow!`,
    html: `
<!DOCTYPE html>
<html>
<body style="${BASE_STYLES} margin:0; padding:0;">
  <div style="max-width:600px; margin:0 auto; padding:40px 20px;">
    <div style="background:#111126; border-radius:16px; padding:32px; border:1px solid #1e1e3a;">
      <h2 style="color:#e94560; margin-top:0;">⏰ Event Tomorrow!</h2>
      <p style="color:#aaa;">Hi ${name}, just a reminder about your upcoming event.</p>
      
      ${event.banner_url ? `<img src="${event.banner_url}" style="width:100%; border-radius:12px; margin:16px 0;" />` : ''}
      
      <h3 style="color:#fff;">${event.title}</h3>
      <p style="color:#aaa;">📅 ${eventDate}</p>
      <p style="color:#aaa;">📍 ${event.venue_name}, ${event.city}</p>
      
      <a href="${process.env.FRONTEND_URL}/dashboard/tickets" 
         style="display:block; text-align:center; background:#e94560; color:#fff; 
                padding:14px 32px; border-radius:8px; text-decoration:none; font-weight:700; margin-top:24px;">
        View My Tickets →
      </a>
    </div>
  </div>
</body>
</html>
    `,
  });
}

module.exports = { sendWelcomeEmail, sendTicketEmail, sendEventReminderEmail };

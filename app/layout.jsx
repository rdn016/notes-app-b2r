import './globals.css';

export const metadata = {
  title: 'Catatan',
};

export default function RootLayout({ children }) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}

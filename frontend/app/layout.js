import "./globals.css";

export const metadata = {
  title: "microservices-ecommerce-platform",
  description: "Portfolio-grade microservices e-commerce platform"
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

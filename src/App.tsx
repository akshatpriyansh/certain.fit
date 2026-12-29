import { lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import Index from "./pages/Index";
import NotFound from "./pages/NotFound";
import SiteLayout from "./components/SiteLayout";
import CertainApp from "./pages/CertainApp";
import Coach from "./pages/Coach";
import HowItWorks from "./pages/HowItWorks";
import Journal from "./pages/Journal";
import Timeline from "./pages/Timeline";
import Programme from "./pages/Programme";
import OurProcess from "./pages/OurProcess";
import YourStrategy from "./pages/YourStrategy";
import Journey from "./pages/Journey";
import FAQ from "./pages/FAQ";
import Editorials from "./pages/Editorials";
import EditorialPost from "./pages/EditorialPost";
import { certainAppPath, strategyPath } from "./lib/site-pages";
import SeoHead from "./components/SeoHead";

const queryClient = new QueryClient();
const ClientApp = lazy(() => import("./client-app/ClientApp"));

export const AppContent = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <SeoHead />
      <Routes>
        <Route
          path="/app/*"
          element={
            <Suspense fallback={<p role="status">Loading the client app...</p>}>
              <ClientApp />
            </Suspense>
          }
        />
        <Route element={<SiteLayout />}>
          <Route path="/" element={<Index />} />
          <Route path={certainAppPath} element={<CertainApp />} />
          <Route path="/coach" element={<Coach />} />
          <Route path="/how-it-works" element={<HowItWorks />} />
          <Route path="/journal" element={<Journal />} />
          <Route path="/life-happens" element={<Navigate to="/programme" replace />} />
          <Route path="/timeline" element={<Timeline />} />
          <Route path="/programme" element={<Programme />} />
          <Route path="/our-process" element={<OurProcess />} />
          <Route path={strategyPath} element={<YourStrategy />} />
          <Route path="/start-journey" element={<Journey />} />
          <Route path="/faq" element={<FAQ />} />
          <Route path="/editorials" element={<Editorials />} />
          <Route path="/editorials/:slug" element={<EditorialPost />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </TooltipProvider>
  </QueryClientProvider>
);

const App = () => <BrowserRouter><AppContent /></BrowserRouter>;

export default App;

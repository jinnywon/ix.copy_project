import { Switch, Route, Redirect } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import { lazy, Suspense } from "react";

// Each page is its own download (owner, 29 Sep 2026: faster first load).
const Home = lazy(() => import("@/pages/Home"));
const Extras = lazy(() => import("@/pages/Extras"));

// App is publicly accessible — no login required.
// All pages render directly without an auth guard.

function Router() {
  return (
    <Suspense fallback={null}>
    <Switch>
      {/* /login is no longer used — redirect to home */}
      {/* 주소: /setup (Xero-Setup), /extra (Extra-Xero). /compare 는 서버가 비교 앱으로 넘긴다. */}
      <Route path="/login">
        <Redirect to="/setup" />
      </Route>
      <Route path="/">
        <Redirect to="/setup" />
      </Route>
      <Route path="/extras">
        <Redirect to="/extra" />
      </Route>

      <Route path="/setup" component={Home} />
      <Route path="/extra" component={Extras} />
      <Route component={NotFound} />
    </Switch>
    </Suspense>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Router />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;

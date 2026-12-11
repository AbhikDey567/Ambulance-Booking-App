import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { jwtDecode } from "jwt-decode";
import axios from "axios";

const API_URL =
  import.meta.env.VITE_API_URL || "http://localhost:8080";

const UPDATE_INTERVAL = 10000;

const useDriverLocationTracking = () => {
  const route = useLocation();

  useEffect(() => {
    let watchId = null;
    let activeToken = null;
    let latestPosition = null;
    let lastUpdate = 0;
    let inFlight = false;
    let controller = null;
    let blockedToken = null;

    const getDriverToken = () => {
      const token = localStorage.getItem("driverToken");
      const role = localStorage.getItem("role");

      if (!token || role !== "driver") return null;

      try {
        const decoded = jwtDecode(token);

        if (
          decoded.role !== "driver" ||
          !decoded.exp ||
          decoded.exp * 1000 <= Date.now()
        ) {
          return null;
        }

        return token;
      } catch {
        return null;
      }
    };

    const stopTracking = () => {
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
      }

      controller?.abort();
      activeToken = null;
      latestPosition = null;
      lastUpdate = 0;
    };

    const updateLocation = async () => {
      const token = getDriverToken();

      if (
        !token ||
        token !== activeToken ||
        !latestPosition ||
        inFlight
      ) return;

      const now = Date.now();

      if (now - lastUpdate < UPDATE_INTERVAL) return;

      // Do not send old GPS readings as fresh locations
      if (now - latestPosition.timestamp > 30000) return;

      lastUpdate = now;
      inFlight = true;
      controller = new AbortController();

      const { latitude, longitude } = latestPosition.coords;

      try {
        await axios.patch(
          `${API_URL}/api/auth/driver/location`,
          {
            lat: latitude,
            lng: longitude
          },
          {
            headers: {
              Authorization: `Bearer ${token}`
            },
            signal: controller.signal,
            timeout: 8000
          }
        );

        console.log("Driver location updated");

      } catch (error) {
        if (axios.isCancel(error)) return;

        const status = error.response?.status;

        if (status === 401 || status === 403) {
          blockedToken = token;
          stopTracking();
        } else {
          console.error("Location update failed:", error.message);
        }
      } finally {
        inFlight = false;
      }
    };

    const syncTracking = () => {
      const token = getDriverToken();

      if (!token || token === blockedToken) {
        stopTracking();
        return;
      }

      if (watchId !== null && activeToken === token) {
        return;
      }

      stopTracking();

      if (!navigator.geolocation) {
        console.error("Geolocation is not supported");
        return;
      }

      activeToken = token;

      watchId = navigator.geolocation.watchPosition(
        (position) => {
          latestPosition = position;
          updateLocation();
        },
        (error) => {
          console.error("GPS error:", error.message);

          if (error.code === 1) {
            blockedToken = token;
            stopTracking();
          }
        },
        {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 5000
        }
      );
    };

    // Start tracking if already logged in
    syncTracking();

    // Detect login/logout and send periodic updates
    const intervalId = setInterval(() => {
      syncTracking();
      updateLocation();
    }, 1000);

    // Detect authentication changes in other tabs
    window.addEventListener("storage", syncTracking);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener("storage", syncTracking);
      stopTracking();
    };

  }, [route.pathname]);

};

export default useDriverLocationTracking;
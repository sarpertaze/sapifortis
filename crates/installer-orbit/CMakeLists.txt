cmake_minimum_required(VERSION 3.20)
project(SapifortisOrbit LANGUAGES C)

add_library(SapifortisOrbit SHARED installer-orbit.c installer-theme.c installer-orbit.def)
target_compile_definitions(SapifortisOrbit PRIVATE UNICODE _UNICODE WIN32_LEAN_AND_MEAN)
target_compile_options(SapifortisOrbit PRIVATE /W4 /WX)
target_link_options(SapifortisOrbit PRIVATE /Brepro)
target_link_libraries(SapifortisOrbit PRIVATE comctl32 dwmapi gdi32 user32)
set_property(TARGET SapifortisOrbit PROPERTY MSVC_RUNTIME_LIBRARY MultiThreaded)

cmake_minimum_required(VERSION 3.22.1)
project(dilocal CXX)

if(NOT MNN_ROOT)
  message(FATAL_ERROR "MNN_ROOT is required")
endif()
if(NOT MNN_LIB_DIR)
  message(FATAL_ERROR "MNN_LIB_DIR is required")
endif()

add_library(dilocal SHARED local_llm_jni.cpp)
target_include_directories(dilocal PRIVATE
  ${MNN_ROOT}/include
  ${MNN_ROOT}/transformers/llm/engine/include
)
target_compile_features(dilocal PRIVATE cxx_std_17)

add_library(MNN SHARED IMPORTED)
set_target_properties(MNN PROPERTIES IMPORTED_LOCATION ${MNN_LIB_DIR}/libMNN.so)

target_link_libraries(dilocal MNN android log)
